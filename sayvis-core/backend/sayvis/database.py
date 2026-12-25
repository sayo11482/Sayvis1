"""SQLite persistence for one installation, with parameterized queries and audit events."""

from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json
import os
import sqlite3
import time
import uuid


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def memory_revision(memory) -> str:
    """Stable content revision, including provenance; timestamps can collide."""
    values = [memory[key] for key in ("id", "title", "content", "kind", "source")]
    payload = json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def memory_record(row) -> dict:
    result = dict(row)
    result["revision"] = memory_revision(result)
    return result


def _audit(db: sqlite3.Connection, action: str, subject: str, subject_id: str = "") -> None:
    # Deliberately excludes credentials, notes, and mission descriptions.
    db.execute(
        "INSERT INTO audit_events (action, subject, subject_id, created_at) VALUES (?, ?, ?, ?)",
        (action, subject, subject_id, timestamp()),
    )


def _execute_schema(db: sqlite3.Connection, script: str) -> None:
    """Execute DDL without executescript's implicit pre-script COMMIT.

    Keeping the caller's BEGIN IMMEDIATE open makes table creation, additive
    migrations and the schema-version bump one serialized transaction.
    """
    statement = ""
    for line in script.splitlines(keepends=True):
        statement += line
        if sqlite3.complete_statement(statement):
            db.execute(statement)
            statement = ""
    if statement.strip():
        raise RuntimeError("Incomplete database schema statement")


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
            if version > 5:
                raise RuntimeError("Database schema is newer than this SAYVIS version")
            db.execute("PRAGMA journal_mode = WAL")
            # Recheck under the write lock: another version may have upgraded
            # the database after the initial read. Never mutate a future schema.
            db.execute("BEGIN IMMEDIATE")
            if db.execute("PRAGMA user_version").fetchone()[0] > 5:
                raise RuntimeError("Database schema is newer than this SAYVIS version")
            _execute_schema(db, """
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
                CREATE TABLE IF NOT EXISTS team_agents (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    specialty TEXT NOT NULL,
                    learning_mission TEXT NOT NULL,
                    continuous_learning INTEGER NOT NULL CHECK (continuous_learning IN (0, 1)),
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS team_knowledge (
                    id TEXT PRIMARY KEY,
                    agent_id TEXT NOT NULL REFERENCES team_agents(id) ON DELETE CASCADE,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS team_rooms (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    brief TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN ('discussion', 'queued')),
                    proposed_decision TEXT NOT NULL DEFAULT '',
                    approved_decision TEXT NOT NULL DEFAULT '',
                    mission_id TEXT REFERENCES missions(id) ON DELETE SET NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS team_room_agents (
                    room_id TEXT NOT NULL REFERENCES team_rooms(id) ON DELETE CASCADE,
                    agent_id TEXT NOT NULL REFERENCES team_agents(id) ON DELETE CASCADE,
                    PRIMARY KEY (room_id, agent_id)
                );
                CREATE TABLE IF NOT EXISTS team_messages (
                    id TEXT PRIMARY KEY,
                    room_id TEXT NOT NULL REFERENCES team_rooms(id) ON DELETE CASCADE,
                    author_type TEXT NOT NULL CHECK (author_type IN ('owner', 'agent')),
                    agent_id TEXT REFERENCES team_agents(id) ON DELETE SET NULL,
                    author_name TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS team_runs (
                    id TEXT PRIMARY KEY,
                    room_id TEXT NOT NULL REFERENCES team_rooms(id) ON DELETE CASCADE,
                    mode TEXT NOT NULL CHECK (mode IN ('discussion', 'summary')),
                    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted')),
                    agent_ids TEXT NOT NULL,
                    total INTEGER NOT NULL,
                    completed INTEGER NOT NULL DEFAULT 0,
                    cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
                    error TEXT NOT NULL DEFAULT '',
                    owner_pid INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS team_knowledge_agent ON team_knowledge(agent_id);
                CREATE INDEX IF NOT EXISTS team_messages_room ON team_messages(room_id);
                CREATE INDEX IF NOT EXISTS team_runs_room ON team_runs(room_id);
                -- One local model at a time, also enforced across server processes.
                CREATE UNIQUE INDEX IF NOT EXISTS team_one_active_run ON team_runs((1))
                    WHERE status IN ('queued', 'running');
                -- Conference input, imported answers, and explicitly selected
                -- memories are private but are NOT encrypted at rest.
                CREATE TABLE IF NOT EXISTS conference_sessions (
                    id TEXT PRIMARY KEY,
                    question TEXT NOT NULL,
                    category TEXT NOT NULL CHECK (category IN ('persian', 'code', 'decision')),
                    selected_memories TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'summarizing', 'completed', 'partial', 'failed', 'cancelled', 'interrupted')),
                    cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
                    summary TEXT NOT NULL DEFAULT '',
                    summary_model TEXT NOT NULL DEFAULT '',
                    summary_provider TEXT NOT NULL DEFAULT 'local' CHECK (summary_provider IN ('local', 'arena')),
                    pending_summary_provider TEXT NOT NULL DEFAULT '' CHECK (pending_summary_provider IN ('', 'local', 'arena')),
                    summary_warning TEXT NOT NULL DEFAULT '',
                    summary_usage TEXT NOT NULL DEFAULT '{}',
                    summary_sources TEXT NOT NULL DEFAULT '[]',
                    pending_summary_sources TEXT NOT NULL DEFAULT '[]',
                    summary_status TEXT NOT NULL DEFAULT 'none' CHECK (summary_status IN ('none', 'current', 'stale', 'failed')),
                    summary_clipped INTEGER NOT NULL DEFAULT 0 CHECK (summary_clipped IN (0, 1)),
                    error TEXT NOT NULL DEFAULT '',
                    owner_pid INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS conference_answers (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES conference_sessions(id) ON DELETE CASCADE,
                    source_id TEXT NOT NULL,
                    source_label TEXT NOT NULL,
                    source_kind TEXT NOT NULL CHECK (source_kind IN ('local', 'cloud', 'agent', 'manual')),
                    model_label TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'success', 'error', 'cancelled')),
                    content TEXT NOT NULL DEFAULT '',
                    error TEXT NOT NULL DEFAULT '',
                    usage_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS conference_answers_session ON conference_answers(session_id);
                CREATE UNIQUE INDEX IF NOT EXISTS conference_one_active ON conference_sessions((1))
                    WHERE status IN ('queued', 'running', 'summarizing');
                -- Virtual text projects only: these are not filesystem paths.
                CREATE TABLE IF NOT EXISTS web_projects (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    html TEXT NOT NULL DEFAULT '',
                    css TEXT NOT NULL DEFAULT '',
                    javascript TEXT NOT NULL DEFAULT '',
                    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
            """)
            # v3 already has the conference table. All additive changes and
            # the version bump share the lock and transaction above.
            columns = {row[1] for row in db.execute("PRAGMA table_info(conference_sessions)")}
            additions = {
                "summary_provider": "TEXT NOT NULL DEFAULT 'local' CHECK (summary_provider IN ('local', 'arena'))",
                "pending_summary_provider": "TEXT NOT NULL DEFAULT '' CHECK (pending_summary_provider IN ('', 'local', 'arena'))",
                "summary_warning": "TEXT NOT NULL DEFAULT ''",
                "summary_usage": "TEXT NOT NULL DEFAULT '{}'",
            }
            for name, definition in additions.items():
                if name not in columns:
                    db.execute(f"ALTER TABLE conference_sessions ADD COLUMN {name} {definition}")
            studio_columns = {row[1] for row in db.execute("PRAGMA table_info(web_projects)")}
            if not {"id", "title", "html", "css", "javascript", "revision", "created_at", "updated_at"}.issubset(studio_columns):
                raise RuntimeError("Incompatible web project table; migration rolled back")
            db.execute("PRAGMA user_version = 5")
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
            return [memory_record(row) for row in db.execute(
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
            return memory_record(db.execute("SELECT * FROM memories WHERE id = ?", (mid,)).fetchone())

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
            return memory_record(db.execute("SELECT * FROM memories WHERE id = ?", (mid,)).fetchone())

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
