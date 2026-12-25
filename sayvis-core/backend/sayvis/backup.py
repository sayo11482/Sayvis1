"""Consistent SQLite backup and offline restore for the single-owner core.

Backups contain unencrypted user data and password hashes. Store them privately.
The operator must stop *all* application processes before restoring.
"""

import argparse
from contextlib import closing
import os
from pathlib import Path
import secrets
import sqlite3
import sys
from urllib.parse import quote

from .config import Settings
from .database import timestamp

REQUIRED_TABLES = {"owner", "sessions", "missions", "memories", "audit_events"}
TEAM_TABLES = {"team_agents", "team_knowledge", "team_rooms", "team_room_agents", "team_messages", "team_runs"}
CONFERENCE_TABLES = {"conference_sessions", "conference_answers"}
CONFERENCE_V4_COLUMNS = {"summary_provider", "pending_summary_provider", "summary_warning", "summary_usage"}
STUDIO_V5_COLUMNS = {"id", "title", "html", "css", "javascript", "revision", "created_at", "updated_at"}


def _read_only(path: Path) -> sqlite3.Connection:
    if not path.is_file():
        raise ValueError(f"Database does not exist: {path}")
    return sqlite3.connect(f"file:{quote(str(path.resolve()), safe='/')}?mode=ro", uri=True, timeout=10)


def _validate(connection: sqlite3.Connection) -> None:
    if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
        raise ValueError("SQLite integrity check failed")
    version = connection.execute("PRAGMA user_version").fetchone()[0]
    if version not in {1, 2, 3, 4, 5}:
        raise ValueError("Unsupported SAYVIS database schema")
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    if (not REQUIRED_TABLES.issubset(tables)
            or (version >= 2 and not TEAM_TABLES.issubset(tables))
            or (version >= 3 and not CONFERENCE_TABLES.issubset(tables))):
        raise ValueError("Not a complete SAYVIS core database")
    if version >= 4:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(conference_sessions)")}
        if not CONFERENCE_V4_COLUMNS.issubset(columns):
            raise ValueError("Not a complete SAYVIS core database")
    if version >= 5:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(web_projects)")}
        if not STUDIO_V5_COLUMNS.issubset(columns):
            raise ValueError("Not a complete SAYVIS core database")


def create_backup(database_path: Path, output: Path) -> Path:
    source_path, output = Path(database_path), Path(output)
    if source_path.resolve() == output.resolve():
        raise ValueError("Backup destination must differ from the database")
    output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with closing(_read_only(source_path)) as source:
        _validate(source)
        # Exclusive creation prevents overwrite and never creates a world-readable file.
        fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.close(fd)
        try:
            with closing(sqlite3.connect(output, timeout=10)) as destination:
                source.backup(destination)
                _validate(destination)
        except Exception:
            output.unlink(missing_ok=True)
            raise
    return output


def restore_backup(database_path: Path, backup_path: Path, *, server_stopped: bool = False) -> Path:
    if not server_stopped:
        raise ValueError("Stop every SAYVIS server process and pass --server-stopped before restoring")
    database_path, backup_path = Path(database_path), Path(backup_path)
    if database_path.resolve() == backup_path.resolve():
        raise ValueError("Backup and database must be different files")
    if not database_path.is_file():
        raise ValueError("Current database does not exist; initialize the core first")
    # Validate before touching current data. Keep a consistent snapshot for undo.
    with closing(_read_only(backup_path)) as source:
        _validate(source)
        suffix = timestamp().replace(":", "").replace("+", "_") + "-" + secrets.token_hex(3)
        previous = database_path.with_name(f"{database_path.stem}.before-restore-{suffix}.sqlite3")
        create_backup(database_path, previous)
        with closing(sqlite3.connect(database_path, timeout=10)) as destination:
            source.backup(destination)
            _validate(destination)
            # A restored backup must not resurrect previously valid sessions.
            destination.execute("DELETE FROM sessions")
            destination.execute(
                "INSERT INTO audit_events (action, subject, subject_id, created_at) VALUES (?, ?, ?, ?)",
                ("restored", "security", "", timestamp()),
            )
            destination.commit()
    return previous


def main() -> int:
    parser = argparse.ArgumentParser(description="SAYVIS local database backup and offline restore")
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("create", help="Create a consistent, unencrypted SQLite backup")
    create.add_argument("path", type=Path)
    restore = sub.add_parser("restore", help="Restore a backup after stopping all app processes")
    restore.add_argument("path", type=Path)
    restore.add_argument("--server-stopped", action="store_true", help="Confirm all SAYVIS server processes are stopped")
    args = parser.parse_args()
    database = Settings.from_env().database_path
    try:
        if args.command == "create":
            print(f"Backup created: {create_backup(database, args.path)}")
            print("Protect this file: its contents are not encrypted.")
        else:
            previous = restore_backup(database, args.path, server_stopped=args.server_stopped)
            print(f"Restored. Previous database backed up to: {previous}")
            print("Existing sessions have been revoked; sign in again.")
        return 0
    except (OSError, sqlite3.Error, ValueError) as exc:
        print(f"Backup/restore failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
