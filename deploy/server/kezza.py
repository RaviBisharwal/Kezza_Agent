#!/usr/bin/env python3
"""Runs Kezza on its server. setup.sh installs this as the `kezza` command, for root.

    kezza configure           Ask for the domain and database once, and create every secret
    kezza release NAME        Switch to an uploaded release (deploy/deploy.sh calls this)
    kezza rollback            Go back to the release that ran before
    kezza status              Show what is running
    kezza admin ...           Administrator accounts, for example: kezza admin provision --email ...
    kezza sms                 Connect MSG91, so people receive their sign-in codes
    kezza set NAME            Change one optional setting
    kezza backup              Write an encrypted database backup now
    kezza check-backup        Check that the newest backup can be read

Secrets stay in /etc/kezza on the server. They are never printed, except the backup passphrase, once.
"""

import argparse
import base64
import fcntl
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
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(os.environ.get("KEZZA_ROOT", "/"))  # Another folder only when this script is being tested.
ETC = ROOT / "etc/kezza"
SRV = ROOT / "srv/kezza"
BACKUPS = ROOT / "var/backups/kezza"
CADDYFILE = ROOT / "etc/caddy/Caddyfile"
CADDY_TEMPLATE = ROOT / "usr/local/share/kezza/Caddyfile"
BACKEND_ENV = ETC / "backend.env"  # The API's settings
OWNER_ENV = ETC / "owner.env"      # The database owner, used only to change the schema
BACKUP_ENV = ETC / "backup.env"
DATABASE_CA = ETC / "database-ca.crt"
CURRENT = SRV / "current"
PREVIOUS = SRV / "previous"

DATABASE, APP_ROLE = "kezza_db", "kezza_app"
PORT = 8000
KEEP_RELEASES = 5
OPTIONAL_SETTINGS = {
    "ALLOW_PUBLIC_AGENT_REGISTRATION", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_SHEETS_EXPORT_ENABLED",
    "GOOGLE_SHEETS_SPREADSHEET_ID", "GOOGLE_SHEETS_TAB_ID", "MSG91_AUTH_KEY", "MSG91_TEMPLATE_ID",
    "PAYMENT_VERIFICATION_API_KEY", "SENTRY_DSN", "SMS_PROVIDER",
}


class Problem(Exception):
    """Something the person running the command can act on."""


# -- files and commands ------------------------------------------------------------

def read_env(path: Path) -> dict[str, str]:
    if not path.is_file():
        raise Problem("This server is not configured yet. Run: kezza configure")
    return dict(re.findall(r"^([A-Z0-9_]+)='([^']*)'$", path.read_text(), re.M))


def write_env(path: Path, values: dict[str, str], *, readable_by_api: bool) -> None:
    for name, value in values.items():
        if re.search(r"['\\\r\n]", value):
            raise Problem(f"{name} cannot contain a quote, a backslash or a line break.")
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    with os.fdopen(handle, "w") as out:
        out.writelines(f"{name}='{value}'\n" for name, value in values.items())
    if os.geteuid() == 0:
        shutil.chown(temporary, "root", "kezza" if readable_by_api else "root")
    os.chmod(temporary, 0o640 if readable_by_api else 0o600)
    os.replace(temporary, path)


def base_env() -> dict[str, str]:
    return {"PATH": os.environ["PATH"], "LANG": "C.UTF-8", "TERM": os.environ.get("TERM", "dumb"), "PYTHONDONTWRITEBYTECODE": "1"}


def run(command: list, **options) -> subprocess.CompletedProcess:
    return subprocess.run([str(part) for part in command], check=True, **options)


def run_app(release: Path, *arguments: str, env_file: Path = BACKEND_ENV, as_api: bool = True, extra: dict | None = None) -> None:
    """Runs Python in a release's backend. `as_api` uses the API's own limited account."""
    command = [release / "backend/.venv/bin/python", *arguments]
    if as_api and os.geteuid() == 0:
        command = ["runuser", "-u", "kezza", "--", *command]
    run(command, cwd=release / "backend", env={**base_env(), "KEZZA_BACKEND_ENV": str(env_file), **(extra or {})})


def psql(owner_url: str, database: str, sql: str, *, transaction: bool = True) -> str:
    """Runs SQL as the database owner. The SQL goes through stdin and the password through the environment."""
    url = urlsplit(owner_url)
    tool = Path("/usr/lib/postgresql/16/bin/psql")
    command = [str(tool) if tool.is_file() else "psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-f", "-"]
    result = subprocess.run(
        [*command, "--single-transaction"] if transaction else command, input=sql, text=True, capture_output=True,
        env={**base_env(), "PGHOST": url.hostname, "PGPORT": str(url.port or 5432), "PGUSER": unquote(url.username),
             "PGPASSWORD": unquote(url.password), "PGDATABASE": database, "PGSSLMODE": "verify-full",
             "PGSSLROOTCERT": str(DATABASE_CA), "PGCONNECT_TIMEOUT": "10"},
    )
    if result.returncode != 0:
        raise Problem(f"The database refused this step: {result.stderr.strip()[-600:]}")
    return result.stdout.strip()


# -- configure ---------------------------------------------------------------------

def configure(_args) -> None:
    if BACKEND_ENV.exists():
        raise Problem("This server is already configured. Use `kezza set NAME` to change an optional setting.")
    domain = input("App address, for example app.kezza.co.in: ").strip().lower()
    if not re.fullmatch(r"(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain):
        raise Problem("Enter only the address, without https:// or a path.")

    print("Database connection string, from the database's page at the host. It is not shown while you paste it.")
    owner = urlsplit(getpass.getpass("postgresql://… : ").strip())
    if owner.scheme not in {"postgres", "postgresql"} or not (owner.hostname and owner.username and owner.password):
        raise Problem("The connection string must look like postgresql://user:password@host:port/database")
    certificate = Path(input("Database CA certificate file [/root/ca-certificate.crt]: ").strip() or "/root/ca-certificate.crt")
    if not certificate.is_file() or "BEGIN CERTIFICATE" not in certificate.read_text(errors="replace"):
        raise Problem(f"{certificate} is not a certificate. Download the CA certificate from the database's page and copy it here.")

    shutil.copyfile(certificate, DATABASE_CA)
    os.chmod(DATABASE_CA, 0o644)
    owner_url, first_database = owner.geturl(), owner.path.lstrip("/") or "postgres"
    version = int(psql(owner_url, first_database, "SHOW server_version_num")) // 10_000
    if version != 16:
        raise Problem(f"The database is PostgreSQL {version}. Kezza is tested with version 16, so create a version 16 database.")
    if psql(owner_url, first_database, f"SELECT 1 FROM pg_database WHERE datname = '{DATABASE}'") != "1":
        psql(owner_url, first_database, f"CREATE DATABASE {DATABASE}", transaction=False)
        print(f"Created the empty database {DATABASE}.")

    origin, passphrase = f"https://{domain}", secrets.token_urlsafe(32)
    user, password = (quote(unquote(part), safe="") for part in (owner.username, owner.password))
    migrations = (f"postgresql+psycopg://{user}:{password}@{owner.hostname}:{owner.port or 5432}/{DATABASE}"
                  f"?sslmode=verify-full&sslrootcert={quote(str(DATABASE_CA), safe='/')}")
    write_env(OWNER_ENV, {"OWNER_URL": f"postgresql://{user}:{password}@{owner.hostname}:{owner.port or 5432}/{DATABASE}",
                          "MIGRATION_DATABASE_URL": migrations}, readable_by_api=False)
    write_env(BACKUP_ENV, {"KEZZA_BACKUP_PASSPHRASE": passphrase}, readable_by_api=False)

    CADDYFILE.parent.mkdir(parents=True, exist_ok=True)
    CADDYFILE.write_text(CADDY_TEMPLATE.read_text().replace("APP_DOMAIN", domain))
    run(["caddy", "validate", "--config", CADDYFILE, "--adapter", "caddyfile"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    run(["systemctl", "reload-or-restart", "caddy"])

    # Written last: its presence means the server is configured.
    write_env(BACKEND_ENV, {
        "APP_ENV": "production", "BACKEND_HOST": "127.0.0.1", "PORT": str(PORT),
        "JWT_SECRET": secrets.token_urlsafe(48),
        "ADMIN_MFA_KEY": base64.urlsafe_b64encode(secrets.token_bytes(32)).decode(),
        "WEB_ALLOWED_ORIGINS": origin, "API_ALLOWED_HOSTS": domain, "APP_PUBLIC_URL": origin,
        # People choose "Referral partner" themselves when they sign up.
        "ALLOW_PUBLIC_AGENT_REGISTRATION": "true",
        "DB_HOST": owner.hostname, "DB_PORT": str(owner.port or 5432), "DB_NAME": DATABASE,
        "DB_USER": APP_ROLE, "DB_PASSWORD": secrets.token_urlsafe(36),
        "DB_SSLMODE": "verify-full", "DB_SSLROOTCERT": str(DATABASE_CA),
        "GOOGLE_SHEETS_EXPORT_ENABLED": "false",
    }, readable_by_api=True)

    print("\nConfigured. Save this backup passphrase in a password manager. It is shown only now:\n")
    print(f"    {passphrase}\n")
    print("Next, on your own computer: bash deploy/deploy.sh")


# -- releases ----------------------------------------------------------------------

def python_environment(release: Path) -> None:
    """Links the release to a virtual environment shared by releases with the same requirements."""
    requirements = [release / "backend" / name for name in ("requirements.txt", "requirements-sheets.txt")]
    digest = hashlib.sha256(sys.version.encode() + b"".join(path.read_bytes() for path in requirements)).hexdigest()[:16]
    environment = SRV / "venvs" / digest
    if not (environment / ".ready").exists():
        print("Installing the API's Python packages…")
        run([sys.executable, "-m", "venv", "--clear", environment], env=base_env())
        run([environment / "bin/python", "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-cache-dir",
             *(part for path in requirements for part in ("-r", path))], env=base_env())
        (environment / ".ready").touch()
    link = release / "backend/.venv"
    link.unlink(missing_ok=True)
    link.symlink_to(environment)


def keep_old_files(release: Path) -> None:
    """Lets a page that was opened before the release still load the screens it has not opened yet."""
    listing = release / "web-files.txt"
    if not listing.exists():
        files = sorted(str(path.relative_to(release / "web")) for path in (release / "web").rglob("*") if path.is_file())
        listing.write_text("\n".join(files))
    if not CURRENT.exists() or CURRENT.resolve() == release.resolve():
        return
    old = CURRENT.resolve()
    for name in (old / "web-files.txt").read_text().splitlines():
        target = release / "web" / name
        if name.startswith(("_expo/static/", "assets/")) and not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(old / "web" / name, target)


def point(link: Path, target: Path) -> None:
    temporary = link.with_name(f".{link.name}.new")
    temporary.unlink(missing_ok=True)
    temporary.symlink_to(target)
    os.replace(temporary, link)


def is_healthy(seconds: int) -> bool:
    host = read_env(BACKEND_ENV)["API_ALLOWED_HOSTS"]
    deadline = time.monotonic() + seconds
    while True:
        try:
            with urlopen(Request(f"http://127.0.0.1:{PORT}/health/db", headers={"Host": host}), timeout=5) as response:
                if response.status == 200:
                    return True
        except OSError:
            pass
        if time.monotonic() >= deadline:
            return False
        time.sleep(1)


def switch(release: Path) -> None:
    """Starts a release, and returns to the running one when the new one does not answer."""
    before = CURRENT.resolve() if CURRENT.exists() else None
    point(CURRENT, release)
    run(["systemctl", "restart", "kezza-api"])
    if is_healthy(45):
        if before and before != release.resolve():
            point(PREVIOUS, before)
        return
    if before and before != release.resolve():
        point(CURRENT, before)
        run(["systemctl", "restart", "kezza-api"])
        raise Problem(f"{release.name} did not start, so {before.name} is running again. See: journalctl -u kezza-api -n 50")
    raise Problem("The API did not start. See: journalctl -u kezza-api -n 50")


def remove_old_releases() -> None:
    in_use = {link.resolve() for link in (CURRENT, PREVIOUS) if link.exists()}
    releases = sorted((path for path in (SRV / "releases").iterdir() if path.is_dir()), key=lambda path: path.stat().st_mtime, reverse=True)
    for path in releases[KEEP_RELEASES:]:
        if path.resolve() not in in_use:
            shutil.rmtree(path)
    linked = {link.resolve() for link in (SRV / "releases").glob("*/backend/.venv")}
    for path in (SRV / "venvs").iterdir():
        if path.resolve() not in linked:
            shutil.rmtree(path)


def release(args) -> None:
    if not re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z._-]{0,63}", args.name):
        raise Problem("That is not a release name.")
    target = SRV / "releases" / args.name
    if not (target / "backend/serve.py").is_file() or not (target / "web/index.html").is_file():
        raise Problem(f"{target} does not hold a complete release.")
    owner = read_env(OWNER_ENV)
    api = read_env(BACKEND_ENV)

    target.touch()
    python_environment(target)
    run(["chmod", "-R", "u=rwX,go=rX", target])
    run_app(target, "-c", "import app.main")  # Stops here when a setting is missing or wrong.

    if CURRENT.exists():
        backup(args)
    print("Updating the database…")
    run_app(target, "-m", "alembic", "upgrade", "head", as_api=False, extra={"MIGRATION_DATABASE_URL": owner["MIGRATION_DATABASE_URL"]})
    settings = {"app_role": APP_ROLE, "app_password": api["DB_PASSWORD"], "owner_role": unquote(urlsplit(owner["OWNER_URL"]).username)}
    variables = "".join(f"\\set {name} '{value}'\n" for name, value in settings.items())
    if psql(owner["OWNER_URL"], DATABASE, f"SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}'") == "1":
        # A rebuilt server has a new password for the account that the database already holds.
        psql(owner["OWNER_URL"], DATABASE, variables + "ALTER ROLE :\"app_role\" PASSWORD :'app_password';\n")
    else:
        psql(owner["OWNER_URL"], DATABASE, variables + (target / "backend/scripts/least_privilege.sql").read_text())
        print(f"Created {APP_ROLE}, the API's limited database account.")

    keep_old_files(target)
    switch(target)
    run(["systemctl", "enable", "--quiet", "kezza-api"])
    run(["systemctl", "enable", "--quiet", "--now", "kezza-backup.timer"])
    remove_old_releases()
    print(f"{args.name} is live at {api['APP_PUBLIC_URL']}")


def rollback(_args) -> None:
    if not PREVIOUS.exists():
        raise Problem("There is no earlier release to go back to.")
    target = PREVIOUS.resolve()
    switch(target)
    print(f"{target.name} is running again. The database keeps its newest changes.")


# -- everyday commands -------------------------------------------------------------

def running_release() -> Path:
    if not CURRENT.exists():
        raise Problem("Nothing is released yet. On your own computer, run: bash deploy/deploy.sh")
    return CURRENT.resolve()


def admin(args) -> None:
    run_app(running_release(), "-m", "app.admin_cli", *args.arguments)


def change_settings(changes: dict[str, str]) -> None:
    values = {name: value for name, value in {**read_env(BACKEND_ENV), **changes}.items() if value}
    active = running_release()
    trial = ETC / "trial.env"
    try:
        write_env(trial, values, readable_by_api=True)
        try:
            run_app(active, "-c", "import app.main", env_file=trial, extra={})
        except subprocess.CalledProcessError:
            raise Problem("The API would not start with that, so nothing was changed. The reason is above.") from None
        os.replace(trial, BACKEND_ENV)
    finally:
        trial.unlink(missing_ok=True)
    run(["systemctl", "restart", "kezza-api"])
    if not is_healthy(45):
        raise Problem("The setting was saved, but the API is not answering. See: journalctl -u kezza-api -n 50")
    print("Saved, and the API is running with it.")


def sms(_args) -> None:
    template = input("MSG91 template ID: ").strip()
    key = getpass.getpass("MSG91 auth key (not shown): ").strip()
    if not template or not key:
        raise Problem("Both the template ID and the auth key are needed.")
    change_settings({"SMS_PROVIDER": "msg91", "MSG91_TEMPLATE_ID": template, "MSG91_AUTH_KEY": key})


def set_option(args) -> None:
    if args.name not in OPTIONAL_SETTINGS:
        raise Problem(f"Choose one of: {', '.join(sorted(OPTIONAL_SETTINGS))}")
    change_settings({args.name: getpass.getpass(f"{args.name} (not shown; leave empty to remove it): ").strip()})


def backup(_args) -> None:
    print("Backing up the database…")
    run_app(running_release(), "-m", "app.backup_cli", "create", "--dir", str(BACKUPS), "--keep-days", "30",
            as_api=False, extra=read_env(BACKUP_ENV))


def newest_backup() -> Path | None:
    return max(BACKUPS.glob("*.kezzabackup"), key=lambda path: path.stat().st_mtime, default=None)


def check_backup(_args) -> None:
    newest = newest_backup()
    if newest is None:
        raise Problem("There is no backup yet. Run: kezza backup")
    run_app(running_release(), "-m", "app.backup_cli", "verify", str(newest), as_api=False, extra=read_env(BACKUP_ENV))


def status(_args) -> None:
    api = read_env(BACKEND_ENV)
    newest = newest_backup()
    age = f"{(time.time() - newest.stat().st_mtime) / 3600:.0f} hours ago" if newest else "none yet"
    print(f"Address:      {api['APP_PUBLIC_URL']}")
    print(f"Release:      {running_release().name}")
    print(f"API:          {'running' if is_healthy(3) else 'NOT ANSWERING (journalctl -u kezza-api -n 50)'}")
    print(f"Sign-in SMS:  {'MSG91' if api.get('SMS_PROVIDER') == 'msg91' else 'not connected, so nobody can sign in with a mobile number (kezza sms)'}")
    print(f"Last backup:  {age}")


def main() -> int:
    parser = argparse.ArgumentParser(prog="kezza", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True, metavar="COMMAND")
    for name, action in (("configure", configure), ("rollback", rollback), ("status", status), ("sms", sms),
                         ("backup", backup), ("check-backup", check_backup)):
        commands.add_parser(name).set_defaults(action=action)
    for name, action in (("release", release), ("set", set_option)):
        command = commands.add_parser(name)
        command.add_argument("name")
        command.set_defaults(action=action)
    commands.add_parser("admin", add_help=False).set_defaults(action=admin)
    # Everything after "admin", options included, belongs to the administrator command.
    own, extra = (sys.argv[1:2], sys.argv[2:]) if sys.argv[1:2] == ["admin"] else (sys.argv[1:], [])
    args = parser.parse_args(own)
    args.arguments = extra

    if ROOT == Path("/") and os.geteuid() != 0:
        print("Run this as root.", file=sys.stderr)
        return 1
    os.umask(0o022)
    try:
        if args.command in {"admin", "status"}:
            args.action(args)
        else:
            with open(SRV / ".lock", "w") as lock:  # One change at a time.
                fcntl.flock(lock, fcntl.LOCK_EX)
                args.action(args)
    except Problem as problem:
        print(f"\n{problem}", file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as error:
        print(f"\nThis step failed: {Path(str(error.cmd[0])).name}", file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
