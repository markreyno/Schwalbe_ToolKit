import hashlib
import os
import re
from datetime import date, datetime
from pathlib import Path

BACKUP_ID = re.compile(r"^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{4}$")
DUMP_HEADER = b"PGDMP"


def backup_is_due(now: datetime, hour: int, minute: int, last_run_on: date | None, enabled: bool) -> bool:
    if not enabled:
        return False
    if (now.hour, now.minute) < (hour, minute):
        return False
    return last_run_on != now.date()


def retention_keep(ids_oldest_first: list[str], retention_count: int) -> list[str]:
    if retention_count < 1:
        raise ValueError("retention")
    extra = len(ids_oldest_first) - retention_count
    if extra <= 0:
        return []
    return ids_oldest_first[:extra]


def new_backup_id(now: datetime) -> str:
    suffix = os.urandom(2).hex()
    return now.strftime("%Y%m%dT%H%M%SZ") + "-" + suffix


def checksum_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_backup(path: Path, expected_sha256: str) -> str | None:
    if not BACKUP_ID.fullmatch(path.stem):
        return "The backup name is not valid."
    if not path.is_file():
        return "The backup file is missing."
    actual = checksum_file(path)
    if not expected_sha256 or actual != expected_sha256:
        return "The backup checksum does not match."
    with path.open("rb") as handle:
        header = handle.read(len(DUMP_HEADER))
    if header != DUMP_HEADER:
        return "The backup is not a PostgreSQL custom-format dump."
    return None


def resolve_backup(directory: Path, backup_id: str) -> Path | None:
    if not BACKUP_ID.fullmatch(backup_id):
        return None
    root = directory.resolve()
    candidate = (root / f"{backup_id}.backup").resolve()
    if candidate.parent != root:
        return None
    return candidate
