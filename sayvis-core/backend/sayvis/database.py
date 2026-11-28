"""SQLite persistence for one installation, with parameterized queries and audit events."""

from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import os
import sqlite3
import time
import uuid


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _audit(db: sqlite3.Connection, action: str, subject: str, subject_id: str = "") -> None:
    # Deliberately excludes credentials, notes, and mission descriptions.
    db.execute(
        "INSERT INTO audit_events (action, subject, subject_id, created_at) VALUES (?, ?, ?, ?)",
        (action, subject, subject_id, timestamp()),
    )


class Database:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self._initialize()

    @contextmanager
    def connect(self):
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def _initialize(self) -> None:
        with self.connect() as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version > 1:
                raise RuntimeError("Database schema is newer than this SAYVIS version")
            db.execute("PRAGMA journal_mode = WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS owner (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    username TEXT NOT NULL UNIQUE,
                    display_name TEXT NOT NULL,
                    password_salt TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    owner_id INTEGER NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
                    expires_at INTEGER NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS missions (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL CHECK (status IN ('planned', 'in_progress', 'blocked', 'done')),
                    priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high')),
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS memories (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL,
                    kind TEXT NOT NULL CHECK (kind IN ('note', 'preference', 'fact', 'idea')),
                    source TEXT NOT NULL DEFAULT 'owner',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS audit_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    action TEXT NOT NULL,
                    subject TEXT NOT NULL,
                    subject_id TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                PRAGMA user_version = 1;
            """)
        # Best-effort restrictive file permissions; encryption at rest is a later task.
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass

    def owner(self) -> dict | None:
        with self.connect() as db:
            row = db.execute("SELECT * FROM owner WHERE id = 1").fetchone()
            return dict(row) if row else None

    def create_owner(self, username: str, display_name: str, salt: str, digest: str,
                     token_hash: str, expires_at: int) -> bool:
        with self.connect() as db:
            # Serialize first-run requests: exactly one can become the owner.
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM owner LIMIT 1").fetchone():
                return False
            db.execute(
                "INSERT INTO owner VALUES (1, ?, ?, ?, ?, ?)",
                (username, display_name, salt, digest, timestamp()),
            )
            db.execute("INSERT INTO sessions VALUES (?, 1, ?, ?)", (token_hash, expires_at, timestamp()))
            _audit(db, "owner_setup", "security")
            return True

    def create_session(self, token_hash: str, expires_at: int) -> None:
        with self.connect() as db:
            db.execute("DELETE FROM sessions WHERE expires_at <= ?", (int(time.time()),))
            db.execute("INSERT INTO sessions VALUES (?, 1, ?, ?)", (token_hash, expires_at, timestamp()))
            _audit(db, "login", "security")

    def session(self, token_hash: str) -> dict | None:
        with self.connect() as db:
            row = db.execute(
                """SELECT owner.id, owner.username, owner.display_name
                   FROM sessions JOIN owner ON sessions.owner_id = owner.id
                   WHERE sessions.token_hash = ? AND sessions.expires_at > ?""",
                (token_hash, int(time.time())),
            ).fetchone()
            return dict(row) if row else None

    def end_session(self, token_hash: str) -> None:
        with self.connect() as db:
            result = db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
            if result.rowcount:
                _audit(db, "logout", "security")

    def list_missions(self) -> list[dict]:
        with self.connect() as db:
            return [dict(row) for row in db.execute(
                "SELECT * FROM missions ORDER BY updated_at DESC, rowid DESC"
            )]

    def create_mission(self, title: str, description: str, priority: str) -> dict:
        mid, now = str(uuid.uuid4()), timestamp()
        with self.connect() as db:
            db.execute(
                "INSERT INTO missions VALUES (?, ?, ?, 'planned', ?, ?, ?)",
                (mid, title, description, priority, now, now),
            )
            _audit(db, "created", "mission", mid)
            return dict(db.execute("SELECT * FROM missions WHERE id = ?", (mid,)).fetchone())

    def update_mission(self, mid: str, changes: dict) -> dict | None:
        allowed = {"title", "description", "priority", "status"}
        changes = {k: v for k, v in changes.items() if k in allowed and v is not None}
        if not changes:
            raise ValueError("No changes supplied")
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM missions WHERE id = ?", (mid,)).fetchone():
                return None
            columns = ", ".join(f"{key} = ?" for key in changes)
            db.execute(f"UPDATE missions SET {columns}, updated_at = ? WHERE id = ?",
                       (*changes.values(), timestamp(), mid))
            _audit(db, "updated", "mission", mid)
            return dict(db.execute("SELECT * FROM missions WHERE id = ?", (mid,)).fetchone())

    def delete_mission(self, mid: str) -> bool:
        with self.connect() as db:
            result = db.execute("DELETE FROM missions WHERE id = ?", (mid,))
            if result.rowcount:
                _audit(db, "deleted", "mission", mid)
            return bool(result.rowcount)

    def list_memories(self) -> list[dict]:
        with self.connect() as db:
            return [dict(row) for row in db.execute(
                "SELECT * FROM memories ORDER BY updated_at DESC, rowid DESC"
            )]

    def create_memory(self, title: str, content: str, kind: str) -> dict:
        mid, now = str(uuid.uuid4()), timestamp()
        with self.connect() as db:
            db.execute(
                "INSERT INTO memories VALUES (?, ?, ?, ?, 'owner', ?, ?)",
                (mid, title, content, kind, now, now),
            )
            _audit(db, "created", "memory", mid)
            return dict(db.execute("SELECT * FROM memories WHERE id = ?", (mid,)).fetchone())

    def update_memory(self, mid: str, changes: dict) -> dict | None:
        allowed = {"title", "content", "kind"}
        changes = {k: v for k, v in changes.items() if k in allowed and v is not None}
        if not changes:
            raise ValueError("No changes supplied")
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM memories WHERE id = ?", (mid,)).fetchone():
                return None
            columns = ", ".join(f"{key} = ?" for key in changes)
            db.execute(f"UPDATE memories SET {columns}, updated_at = ? WHERE id = ?",
                       (*changes.values(), timestamp(), mid))
            _audit(db, "updated", "memory", mid)
            return dict(db.execute("SELECT * FROM memories WHERE id = ?", (mid,)).fetchone())

    def delete_memory(self, mid: str) -> bool:
        with self.connect() as db:
            result = db.execute("DELETE FROM memories WHERE id = ?", (mid,))
            if result.rowcount:
                _audit(db, "deleted", "memory", mid)
            return bool(result.rowcount)

    def events(self, limit: int = 50) -> list[dict]:
        with self.connect() as db:
            return [dict(row) for row in db.execute(
                "SELECT id, action, subject, subject_id, created_at FROM audit_events ORDER BY id DESC LIMIT ?",
                (limit,),
            )]
