"""Encrypted PostgreSQL backups and restore checks for the Kezza database.

From the backend directory:

    .venv/bin/python -m app.backup_cli create  [--dir ~/kezza-backups] [--keep-days 30]
    .venv/bin/python -m app.backup_cli verify  FILE [--restore-check]
    .venv/bin/python -m app.backup_cli restore FILE --into NEW_DATABASE

The database dump is encrypted while it streams out of pg_dump, so no unencrypted
copy is written to disk. The passphrase comes from KEZZA_BACKUP_PASSPHRASE or a
prompt. Keep it in a password manager, apart from the backups: without it a backup
cannot be restored, and with it anyone holding a backup can read patient data.

`verify --restore-check` and `restore` create a database, so they connect as an
administrative PostgreSQL role (libpq defaults, or --admin-host/--admin-port/--admin-user).
"""

import argparse
import getpass
import hashlib
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cryptography.exceptions import InvalidTag  # noqa: E402
from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # noqa: E402
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt  # noqa: E402

MAGIC = b"KEZZABK1"
HEADER_LENGTH = len(MAGIC) + 16 + 8 + 4
CHUNK_SIZE = 1024 * 1024
SUFFIX = ".kezzabackup"
MIN_PASSPHRASE_LENGTH = 16
DEFAULT_DIR = Path.home() / "kezza-backups"


class BackupError(Exception):
    pass


# -- encryption --------------------------------------------------------------------
# Each chunk is sealed with AES-256-GCM. Its nonce carries the chunk number and its
# associated data carries the header, the chunk number and a final-chunk flag, so a
# reordered, spliced, truncated or extended file fails to decrypt.

def _key(passphrase: str, salt: bytes) -> bytes:
    return Scrypt(salt=salt, length=32, n=2**15, r=8, p=1).derive(passphrase.encode("utf-8"))


def _seal_parameters(header: bytes, prefix: bytes, index: int, last: bool) -> tuple[bytes, bytes]:
    return prefix + index.to_bytes(4, "big"), header + index.to_bytes(8, "big") + (b"\x01" if last else b"\x00")


def encrypt_stream(source, destination, passphrase: str, *, chunk_size: int = CHUNK_SIZE) -> None:
    salt, prefix = secrets.token_bytes(16), secrets.token_bytes(8)
    header = MAGIC + salt + prefix + chunk_size.to_bytes(4, "big")
    aead = AESGCM(_key(passphrase, salt))
    destination.write(header)
    index, current = 0, source.read(chunk_size)
    while True:
        following = source.read(chunk_size)
        last = not following
        nonce, associated = _seal_parameters(header, prefix, index, last)
        sealed = aead.encrypt(nonce, current, associated)
        destination.write(len(sealed).to_bytes(4, "big") + sealed)
        if last:
            return
        index, current = index + 1, following


def _read_sealed(source, chunk_size: int) -> bytes | None:
    length_bytes = source.read(4)
    if not length_bytes:
        return None
    if len(length_bytes) != 4:
        raise BackupError("The backup is truncated")
    length = int.from_bytes(length_bytes, "big")
    if not 16 <= length <= chunk_size + 16:
        raise BackupError("The backup is corrupt")
    sealed = source.read(length)
    if len(sealed) != length:
        raise BackupError("The backup is truncated")
    return sealed


def decrypt_stream(source, destination, passphrase: str) -> None:
    header = source.read(HEADER_LENGTH)
    if len(header) != HEADER_LENGTH or not header.startswith(MAGIC):
        raise BackupError("This is not a Kezza backup file")
    salt, prefix = header[8:24], header[24:32]
    chunk_size = int.from_bytes(header[32:36], "big")
    if not 1 <= chunk_size <= 64 * 1024 * 1024:
        raise BackupError("The backup is corrupt")
    aead = AESGCM(_key(passphrase, salt))
    index, pending = 0, _read_sealed(source, chunk_size)
    if pending is None:
        raise BackupError("The backup is truncated")
    while True:
        following = _read_sealed(source, chunk_size)
        last = following is None
        nonce, associated = _seal_parameters(header, prefix, index, last)
        try:
            destination.write(aead.decrypt(nonce, pending, associated))
        except InvalidTag:
            raise BackupError("Wrong passphrase, or the backup was altered or truncated") from None
        if last:
            return
        index, pending = index + 1, following


# -- PostgreSQL ------------------------------------------------------------------------

def _private_file(path: Path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb")


def _database():
    """Connection settings of the app's own database, passed to libpq through its environment."""
    from sqlalchemy import text

    from app.database import engine

    url = engine.url
    if url.get_backend_name() != "postgresql":
        raise BackupError("Backups need the PostgreSQL database configured for the app")
    env = {**os.environ, "PGHOST": url.host or "localhost", "PGPORT": str(url.port or 5432),
           "PGUSER": url.username or "", "PGDATABASE": url.database or ""}
    if url.password:
        env["PGPASSWORD"] = url.password
    for option, variable in (("sslmode", "PGSSLMODE"), ("sslrootcert", "PGSSLROOTCERT")):
        if url.query.get(option):
            env[variable] = url.query[option]
    with engine.connect() as connection:
        server_major = int(connection.execute(text("SHOW server_version_num")).scalar()) // 10_000
    return url.database, env, server_major


def _client_tools(server_major: int, override: str | None) -> Path:
    """Prefer client tools of the server's own major version; newer ones can emit settings it rejects."""
    candidates = [Path(override)] if override else [
        Path(f"/opt/homebrew/opt/postgresql@{server_major}/bin"),
        Path(f"/usr/local/opt/postgresql@{server_major}/bin"),
        Path(f"/Applications/Postgres.app/Contents/Versions/{server_major}/bin"),
        Path(f"/usr/lib/postgresql/{server_major}/bin"),
    ]
    for directory in candidates:
        if (directory / "pg_dump").is_file():
            return directory
    found = shutil.which("pg_dump")
    if not found:
        raise BackupError("pg_dump was not found. Install the PostgreSQL client tools or pass --pg-bin")
    return Path(found).parent


def _run(command: list, env: dict, what: str) -> str:
    result = subprocess.run([str(part) for part in command], env=env, capture_output=True, text=True)
    if result.returncode != 0:
        raise BackupError(f"{what} failed: {result.stderr.strip()[-800:]}")
    return result.stdout


def _admin_env(args) -> dict:
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    for value, variable in ((args.admin_host, "PGHOST"), (args.admin_port, "PGPORT"), (args.admin_user, "PGUSER")):
        if value:
            env[variable] = str(value)
    return env


_COUNT_QUERY = (
    "select coalesce(string_agg(format('select %L, count(*) from public.%I', tablename, tablename), "
    "' union all ' order by tablename), 'select null, 0 where false') from pg_tables where schemaname = 'public'"
)


def _table_counts(tools: Path, env: dict, database: str) -> dict[str, int]:
    psql = [tools / "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", database]
    query = _run([*psql, "-c", _COUNT_QUERY], env, "Listing tables").strip()
    rows = _run([*psql, "-F", "\t", "-c", query], env, "Counting rows").splitlines()
    return {name: int(count) for name, count in (row.split("\t") for row in rows if row)}


def _passphrase(confirm: bool) -> str:
    passphrase = os.environ.get("KEZZA_BACKUP_PASSPHRASE")
    if passphrase is None:
        passphrase = getpass.getpass("Backup passphrase: ")
        if confirm and getpass.getpass("Repeat the backup passphrase: ") != passphrase:
            raise BackupError("The passphrases do not match")
    if len(passphrase) < MIN_PASSPHRASE_LENGTH:
        raise BackupError(f"Use a backup passphrase of at least {MIN_PASSPHRASE_LENGTH} characters")
    return passphrase


def prune_backups(directory: Path, keep_days: int, *, now: float | None = None, keep: Path | None = None) -> list[Path]:
    if keep_days <= 0:
        return []
    cutoff = (time.time() if now is None else now) - keep_days * 86_400
    removed = []
    for path in directory.glob(f"*{SUFFIX}"):
        if path != keep and path.is_file() and path.stat().st_mtime < cutoff:
            path.unlink()
            removed.append(path)
    return removed


def create_backup(directory: Path, passphrase: str, *, keep_days: int, pg_bin: str | None = None) -> Path:
    database, env, server_major = _database()
    tools = _client_tools(server_major, pg_bin)
    if not directory.exists():
        directory.mkdir(parents=True, mode=0o700)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    final = directory / f"{database}-{stamp}{SUFFIX}"
    partial = final.with_name(final.name + ".partial")
    with tempfile.TemporaryFile() as errors:
        dump = subprocess.Popen([str(tools / "pg_dump"), "--format=custom", "--no-password"],
                                stdout=subprocess.PIPE, stderr=errors, env=env)
        try:
            with _private_file(partial) as out:
                encrypt_stream(dump.stdout, out, passphrase)
            if dump.wait() != 0:
                errors.seek(0)
                raise BackupError(f"pg_dump failed: {errors.read().decode(errors='replace').strip()[-800:]}")
            os.replace(partial, final)
        except BaseException:
            if dump.poll() is None:
                dump.kill()
                dump.wait()
            partial.unlink(missing_ok=True)
            raise
    prune_backups(directory, keep_days, keep=final)
    return final


def _decrypted_copy(path: Path, passphrase: str, workdir: str) -> Path:
    plain = Path(workdir) / "database.dump"
    try:
        with open(path, "rb") as source, _private_file(plain) as destination:
            decrypt_stream(source, destination, passphrase)
    except BaseException:
        plain.unlink(missing_ok=True)
        raise
    return plain


def verify_backup(path: Path, passphrase: str, args) -> dict:
    database, env, server_major = _database()
    tools = _client_tools(server_major, args.pg_bin)
    with tempfile.TemporaryDirectory(prefix="kezza-verify-") as workdir:
        os.chmod(workdir, 0o700)
        plain = _decrypted_copy(path, passphrase, workdir)
        listing = _run([tools / "pg_restore", "--list", plain], env, "Reading the backup")
        report = {"archive_entries": sum(1 for line in listing.splitlines() if re.match(r"^\d+;", line)),
                  "tables_with_data": sum(1 for line in listing.splitlines() if " TABLE DATA " in line)}
        if not args.restore_check:
            return report
        admin = _admin_env(args)
        scratch = f"kezza_restore_check_{secrets.token_hex(4)}"
        _run([tools / "createdb", scratch], admin, "Creating the restore-check database")
        try:
            _run([tools / "pg_restore", "--no-owner", "--no-privileges", "--exit-on-error",
                  "--dbname", scratch, plain], admin, "Restoring the backup")
            restored = _table_counts(tools, admin, scratch)
        finally:
            _run([tools / "dropdb", "--if-exists", scratch], admin, "Dropping the restore-check database")
        live = _table_counts(tools, env, database)
        report.update(restored_tables=len(restored), restored_rows=sum(restored.values()),
                      differences_from_live={name: (restored.get(name), live.get(name))
                                             for name in sorted(set(restored) | set(live))
                                             if restored.get(name) != live.get(name)})
        return report


def restore_backup(path: Path, passphrase: str, target: str, args) -> None:
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", target):
        raise BackupError("Name the new database with lowercase letters, digits and underscores")
    _, _, server_major = _database()
    tools = _client_tools(server_major, args.pg_bin)
    admin = _admin_env(args)
    with tempfile.TemporaryDirectory(prefix="kezza-restore-") as workdir:
        os.chmod(workdir, 0o700)
        plain = _decrypted_copy(path, passphrase, workdir)
        _run([tools / "createdb", target], admin, "Creating the target database")  # refuses an existing name
        _run([tools / "pg_restore", "--no-owner", "--exit-on-error", "--dbname", target, plain],
             admin, "Restoring the backup")


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Encrypted Kezza database backups")
    parser.add_argument("--pg-bin", help="Directory with pg_dump, pg_restore, psql, createdb and dropdb")
    for flag in ("--admin-host", "--admin-port", "--admin-user"):
        parser.add_argument(flag, help="Administrative connection used to create databases (libpq default otherwise)")
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create", help="Write an encrypted backup of the app database")
    create.add_argument("--dir", type=Path, default=DEFAULT_DIR, help=f"Backup directory (default {DEFAULT_DIR})")
    create.add_argument("--keep-days", type=int, default=30, help="Delete backups older than this; 0 keeps all")
    verify = commands.add_parser("verify", help="Decrypt a backup and check it can be read")
    verify.add_argument("file", type=Path)
    verify.add_argument("--restore-check", action="store_true",
                        help="Also restore into a temporary database, count rows and drop it")
    restore = commands.add_parser("restore", help="Restore a backup into a new database")
    restore.add_argument("file", type=Path)
    restore.add_argument("--into", required=True, help="Name of the new database to create")
    args = parser.parse_args(argv)

    try:
        if args.command == "create":
            path = create_backup(args.dir.expanduser(), _passphrase(confirm=True), keep_days=args.keep_days,
                                 pg_bin=args.pg_bin)
            print(f"Encrypted backup written: {path}")
            print(f"SHA-256: {_sha256(path)}")
        elif args.command == "verify":
            report = verify_backup(args.file.expanduser(), _passphrase(confirm=False), args)
            for key, value in report.items():
                print(f"{key}: {value}")
        else:
            restore_backup(args.file.expanduser(), _passphrase(confirm=False), args.into, args)
            print(f"Restored into the new database '{args.into}'. Point DB_NAME at it only after checking the data.")
    except BackupError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
