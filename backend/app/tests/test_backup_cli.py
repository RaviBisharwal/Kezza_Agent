import io
import os
import time

import pytest

from app.backup_cli import (
    HEADER_LENGTH,
    SUFFIX,
    BackupError,
    decrypt_stream,
    encrypt_stream,
    prune_backups,
)

PASSPHRASE = "a long test passphrase for backups"
DATA = os.urandom(10_000) + b"patient row +919876501234" + os.urandom(5_000)


def sealed(data=DATA, chunk_size=4096, passphrase=PASSPHRASE):
    out = io.BytesIO()
    encrypt_stream(io.BytesIO(data), out, passphrase, chunk_size=chunk_size)
    return out.getvalue()


def opened(blob, passphrase=PASSPHRASE):
    out = io.BytesIO()
    decrypt_stream(io.BytesIO(blob), out, passphrase)
    return out.getvalue()


def chunks(blob):
    """Split a backup into its header and its length-prefixed chunks."""
    header, rest, parts = blob[:HEADER_LENGTH], blob[HEADER_LENGTH:], []
    while rest:
        length = int.from_bytes(rest[:4], "big")
        parts.append(rest[:4 + length])
        rest = rest[4 + length:]
    return header, parts


@pytest.mark.parametrize("data", [DATA, b"", b"x" * 4096, b"y" * 4097])
def test_round_trip_and_no_plaintext_in_the_file(data):
    blob = sealed(data)
    assert opened(blob) == data
    if data:
        assert b"+919876501234" not in blob and data[:64] not in blob


def test_the_same_data_encrypts_differently_each_time():
    assert sealed() != sealed()


def test_a_wrong_passphrase_is_refused():
    with pytest.raises(BackupError, match="Wrong passphrase"):
        opened(sealed(), passphrase="not the right passphrase at all")


def test_any_altered_byte_is_detected():
    blob = bytearray(sealed())
    for position in (HEADER_LENGTH - 1, HEADER_LENGTH + 10, len(blob) // 2, len(blob) - 1):
        altered = bytearray(blob)
        altered[position] ^= 0x01
        with pytest.raises(BackupError):
            opened(bytes(altered))


def test_dropping_reordering_or_adding_chunks_is_detected():
    header, parts = chunks(sealed())
    assert len(parts) >= 4
    attempts = {
        "last chunk dropped": header + b"".join(parts[:-1]),
        "middle chunk dropped": header + b"".join(parts[:1] + parts[2:]),
        "chunks swapped": header + b"".join([parts[1], parts[0], *parts[2:]]),
        "chunk repeated at the end": header + b"".join(parts + parts[-1:]),
        "cut inside a chunk": header + b"".join(parts)[:-7],
        "header only": header,
    }
    for name, blob in attempts.items():
        with pytest.raises(BackupError):
            opened(blob)
            pytest.fail(name)


def test_chunks_cannot_be_spliced_between_backups():
    header, parts = chunks(sealed())
    _, other_parts = chunks(sealed())  # same data and passphrase, different salt and nonces
    with pytest.raises(BackupError):
        opened(header + b"".join([parts[0], other_parts[1], *parts[2:]]))


def test_other_files_are_refused():
    with pytest.raises(BackupError, match="not a Kezza backup"):
        opened(b"PGDMP" + os.urandom(100))


def test_pruning_removes_only_old_backups(tmp_path):
    now = time.time()
    old, recent, current = (tmp_path / f"kezza_db-{n}{SUFFIX}" for n in ("old", "recent", "current"))
    unrelated = tmp_path / "notes.txt"
    for path in (old, recent, current, unrelated):
        path.write_bytes(b"x")
    os.utime(old, (now - 40 * 86_400,) * 2)
    os.utime(unrelated, (now - 400 * 86_400,) * 2)
    os.utime(current, (now - 90 * 86_400,) * 2)  # the backup just written is never removed

    assert prune_backups(tmp_path, 30, now=now, keep=current) == [old]
    assert sorted(p.name for p in tmp_path.iterdir()) == sorted(p.name for p in (recent, current, unrelated))
    assert prune_backups(tmp_path, 0, now=now) == []
