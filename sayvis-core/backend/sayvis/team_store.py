"""Persistence for a small, single-owner team workspace.

Profiles and notes are owner-supplied context, not evidence that a model was
trained. Model replies are recorded separately from owner messages.
"""

import json
import os
import sqlite3
import uuid

from .database import Database, _audit, timestamp

MAX_AGENTS = 20
ACTIVE_RUNS = ("queued", "running")


class TeamNotFound(Exception):
    pass


class TeamConflict(Exception):
    pass


def _agent(row) -> dict:
    result = dict(row)
    result["continuous_learning"] = bool(result["continuous_learning"])
    return result


def _run(row) -> dict | None:
    if row is None:
        return None
    result = dict(row)
    result["agent_ids"] = json.loads(result["agent_ids"])
    result["cancel_requested"] = bool(result["cancel_requested"])
    result.pop("owner_pid", None)
    return result


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


class TeamStore:
    def __init__(self, database: Database):
        self.db = database
        # Recover a run orphaned by a stopped server. Do not interrupt a live
        # worker if another instance happens to use the same database.
        with self.db.connect() as db:
            rows = db.execute("SELECT id, owner_pid FROM team_runs WHERE status IN ('queued','running')").fetchall()
            for row in rows:
                if not _pid_alive(row["owner_pid"]):
                    db.execute("UPDATE team_runs SET status='interrupted', error=?, updated_at=? WHERE id=? AND status IN ('queued','running')",
                               ("اجرای قبلی با توقف سرور قطع شد؛ می‌توانید دوباره شروع کنید.", timestamp(), row["id"]))

    def agents(self) -> list[dict]:
        with self.db.connect() as db:
            return [_agent(row) for row in db.execute(
                """SELECT a.*, (SELECT COUNT(*) FROM team_knowledge k WHERE k.agent_id=a.id) AS knowledge_count
                   FROM team_agents a ORDER BY a.created_at, a.rowid"""
            )]

    def agent(self, agent_id: str) -> dict | None:
        with self.db.connect() as db:
            row = db.execute(
                """SELECT a.*, (SELECT COUNT(*) FROM team_knowledge k WHERE k.agent_id=a.id) AS knowledge_count
                   FROM team_agents a WHERE a.id=?""", (agent_id,)
            ).fetchone()
            return _agent(row) if row else None

    def create_agent(self, data: dict) -> dict:
        agent_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT COUNT(*) FROM team_agents").fetchone()[0] >= MAX_AGENTS:
                raise TeamConflict("ظرفیت میز کار ۲۰ ایجنت است.")
            db.execute("INSERT INTO team_agents VALUES (?,?,?,?,?,?,?)", (
                agent_id, data["name"], data["specialty"], data["learning_mission"],
                int(data["continuous_learning"]), now, now,
            ))
            _audit(db, "created", "agent", agent_id)
        return self.agent(agent_id)

    def update_agent(self, agent_id: str, changes: dict) -> dict:
        allowed = {"name", "specialty", "learning_mission", "continuous_learning"}
        changes = {key: value for key, value in changes.items() if key in allowed and value is not None}
        if not changes:
            raise ValueError("No changes supplied")
        if "continuous_learning" in changes:
            changes["continuous_learning"] = int(changes["continuous_learning"])
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM team_agents WHERE id=?", (agent_id,)).fetchone():
                raise TeamNotFound()
            columns = ", ".join(f"{key}=?" for key in changes)
            db.execute(f"UPDATE team_agents SET {columns}, updated_at=? WHERE id=?",
                       (*changes.values(), timestamp(), agent_id))
            _audit(db, "updated", "agent", agent_id)
        return self.agent(agent_id)

    def delete_agent(self, agent_id: str) -> None:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            busy = db.execute(
                """SELECT 1 FROM team_runs r JOIN team_room_agents ra ON ra.room_id=r.room_id
                   WHERE ra.agent_id=? AND r.status IN ('queued','running') LIMIT 1""", (agent_id,)
            ).fetchone()
            if busy:
                raise TeamConflict("ابتدا گفت‌وگوی در حال اجرا را متوقف کنید.")
            if not db.execute("DELETE FROM team_agents WHERE id=?", (agent_id,)).rowcount:
                raise TeamNotFound()
            _audit(db, "deleted", "agent", agent_id)

    def knowledge(self, agent_id: str) -> list[dict]:
        with self.db.connect() as db:
            if not db.execute("SELECT 1 FROM team_agents WHERE id=?", (agent_id,)).fetchone():
                raise TeamNotFound()
            return [dict(row) for row in db.execute(
                "SELECT id, agent_id, content, created_at FROM team_knowledge WHERE agent_id=? ORDER BY rowid DESC LIMIT 100",
                (agent_id,),
            )]

    def add_knowledge(self, agent_id: str, content: str) -> dict:
        item_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM team_agents WHERE id=?", (agent_id,)).fetchone():
                raise TeamNotFound()
            db.execute("INSERT INTO team_knowledge VALUES (?,?,?,?)", (item_id, agent_id, content, now))
            _audit(db, "created", "agent_knowledge", item_id)
        return {"id": item_id, "agent_id": agent_id, "content": content, "created_at": now}

    def delete_knowledge(self, agent_id: str, item_id: str) -> None:
        with self.db.connect() as db:
            if not db.execute("DELETE FROM team_knowledge WHERE id=? AND agent_id=?", (item_id, agent_id)).rowcount:
                raise TeamNotFound()
            _audit(db, "deleted", "agent_knowledge", item_id)

    def rooms(self) -> list[dict]:
        with self.db.connect() as db:
            return [dict(row) for row in db.execute(
                """SELECT r.*, (SELECT COUNT(*) FROM team_room_agents ra WHERE ra.room_id=r.id) AS agent_count,
                          (SELECT COUNT(*) FROM team_messages m WHERE m.room_id=r.id) AS message_count
                   FROM team_rooms r ORDER BY r.updated_at DESC, r.rowid DESC"""
            )]

    def create_room(self, title: str, brief: str, agent_ids: list[str]) -> dict:
        room_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            placeholders = ",".join("?" for _ in agent_ids)
            count = db.execute(f"SELECT COUNT(*) FROM team_agents WHERE id IN ({placeholders})", agent_ids).fetchone()[0]
            if count != len(agent_ids):
                raise TeamConflict("یکی از ایجنت‌های انتخاب‌شده دیگر وجود ندارد.")
            db.execute("INSERT INTO team_rooms (id,title,brief,status,created_at,updated_at) VALUES (?,?,?,'discussion',?,?)",
                       (room_id, title, brief, now, now))
            db.executemany("INSERT INTO team_room_agents (room_id,agent_id) VALUES (?,?)", [(room_id, a) for a in agent_ids])
            _audit(db, "created", "team_room", room_id)
        return self.room(room_id)

    def room(self, room_id: str) -> dict:
        with self.db.connect() as db:
            row = db.execute("SELECT * FROM team_rooms WHERE id=?", (room_id,)).fetchone()
            if not row:
                raise TeamNotFound()
            result = dict(row)
            result["agents"] = [_agent(agent) for agent in db.execute(
                """SELECT a.*, (SELECT COUNT(*) FROM team_knowledge k WHERE k.agent_id=a.id) AS knowledge_count
                   FROM team_room_agents ra JOIN team_agents a ON a.id=ra.agent_id
                   WHERE ra.room_id=? ORDER BY ra.rowid""", (room_id,)
            )]
            # The interface shows the most recent 200 messages; the database keeps all.
            messages = db.execute("SELECT * FROM team_messages WHERE room_id=? ORDER BY rowid DESC LIMIT 200", (room_id,)).fetchall()
            result["messages"] = [dict(message) for message in reversed(messages)]
            result["run"] = _run(db.execute("SELECT * FROM team_runs WHERE room_id=? ORDER BY rowid DESC LIMIT 1", (room_id,)).fetchone())
            return result

    def delete_room(self, room_id: str) -> None:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM team_runs WHERE room_id=? AND status IN ('queued','running')", (room_id,)).fetchone():
                raise TeamConflict("ابتدا گفت‌وگوی در حال اجرا را متوقف کنید.")
            if not db.execute("DELETE FROM team_rooms WHERE id=?", (room_id,)).rowcount:
                raise TeamNotFound()
            # A previously created mission is intentionally not deleted.
            _audit(db, "deleted", "team_room", room_id)

    def add_owner_message(self, room_id: str, author_name: str, content: str) -> dict:
        message_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM team_rooms WHERE id=?", (room_id,)).fetchone():
                raise TeamNotFound()
            db.execute("INSERT INTO team_messages VALUES (?,?,'owner',NULL,?,?,?)", (message_id, room_id, author_name, content, now))
            db.execute("UPDATE team_rooms SET updated_at=? WHERE id=?", (now, room_id))
            _audit(db, "created", "team_message", message_id)
        return {"id": message_id, "room_id": room_id, "author_type": "owner", "agent_id": None, "author_name": author_name, "content": content, "created_at": now}

    def create_run(self, room_id: str, mode: str, agent_ids: list[str]) -> dict:
        run_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM team_rooms WHERE id=?", (room_id,)).fetchone():
                raise TeamNotFound()
            if db.execute("SELECT 1 FROM team_runs WHERE status IN ('queued','running')").fetchone():
                raise TeamConflict("یک گفت‌وگوی محلی در حال اجراست؛ ابتدا منتظر پایان آن بمانید.")
            if mode == "discussion":
                if not agent_ids:
                    raise TeamConflict("دست‌کم یک ایجنت برای گفتگو انتخاب کنید.")
                placeholders = ",".join("?" for _ in agent_ids)
                found = db.execute(f"SELECT COUNT(*) FROM team_room_agents WHERE room_id=? AND agent_id IN ({placeholders})",
                                   (room_id, *agent_ids)).fetchone()[0]
                if found != len(agent_ids):
                    raise TeamConflict("ایجنت انتخاب‌شده عضو این اتاق نیست.")
                total = len(agent_ids) + 1  # one synthesis after the individual replies
            else:
                if not db.execute("SELECT 1 FROM team_messages WHERE room_id=? AND author_type='agent' LIMIT 1", (room_id,)).fetchone():
                    raise TeamConflict("برای جمع‌بندی ابتدا پاسخ دست‌کم یک ایجنت لازم است.")
                agent_ids, total = [], 1
            try:
                db.execute("INSERT INTO team_runs (id,room_id,mode,status,agent_ids,total,owner_pid,created_at,updated_at) VALUES (?,?,?,'queued',?,?,?,?,?)",
                           (run_id, room_id, mode, json.dumps(agent_ids), total, os.getpid(), now, now))
            except sqlite3.IntegrityError as exc:
                raise TeamConflict("یک گفت‌وگوی محلی دیگر در حال اجراست.") from exc
            _audit(db, "started", "team_run", run_id)
            return _run(db.execute("SELECT * FROM team_runs WHERE id=?", (run_id,)).fetchone())

    def run(self, run_id: str) -> dict:
        with self.db.connect() as db:
            row = db.execute("SELECT * FROM team_runs WHERE id=?", (run_id,)).fetchone()
            if not row:
                raise TeamNotFound()
            return _run(row)

    def mark_running(self, run_id: str) -> None:
        with self.db.connect() as db:
            db.execute("UPDATE team_runs SET status='running', updated_at=? WHERE id=? AND status='queued'", (timestamp(), run_id))

    def cancel_run(self, room_id: str, run_id: str) -> None:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            run = db.execute("SELECT status FROM team_runs WHERE id=? AND room_id=?", (run_id, room_id)).fetchone()
            if not run:
                raise TeamNotFound()
            if run["status"] not in ACTIVE_RUNS:
                raise TeamConflict("این گفتگو دیگر در حال اجرا نیست.")
            db.execute("UPDATE team_runs SET cancel_requested=1, updated_at=? WHERE id=?", (timestamp(), run_id))
            _audit(db, "cancel_requested", "team_run", run_id)

    def record_agent_reply(self, run_id: str, room_id: str, agent: dict, content: str) -> None:
        now, message_id = timestamp(), str(uuid.uuid4())
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            run = db.execute("SELECT status FROM team_runs WHERE id=? AND room_id=?", (run_id, room_id)).fetchone()
            if not run or run["status"] not in ACTIVE_RUNS:
                return
            db.execute("INSERT INTO team_messages VALUES (?,?,'agent',?,?,?,?)",
                       (message_id, room_id, agent["id"], agent["name"], content, now))
            db.execute("UPDATE team_rooms SET updated_at=? WHERE id=?", (now, room_id))
            db.execute("UPDATE team_runs SET completed=completed+1, updated_at=? WHERE id=?", (now, run_id))
            _audit(db, "replied", "team_message", message_id)

    def record_proposal(self, run_id: str, room_id: str, content: str) -> None:
        now = timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            run = db.execute("SELECT status FROM team_runs WHERE id=? AND room_id=?", (run_id, room_id)).fetchone()
            if not run or run["status"] not in ACTIVE_RUNS:
                return
            db.execute("UPDATE team_rooms SET proposed_decision=?, updated_at=? WHERE id=?", (content[:2000], now, room_id))
            db.execute("UPDATE team_runs SET completed=completed+1, updated_at=? WHERE id=?", (now, run_id))
            _audit(db, "proposed", "team_room", room_id)

    def finish_run(self, run_id: str, status: str, error: str = "") -> None:
        if status not in {"completed", "failed", "cancelled", "interrupted"}:
            raise ValueError("Invalid run status")
        with self.db.connect() as db:
            db.execute("UPDATE team_runs SET status=?, error=?, updated_at=? WHERE id=? AND status IN ('queued','running')",
                       (status, error, timestamp(), run_id))

    def approve_decision(self, room_id: str, content: str) -> dict:
        mission_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            room = db.execute("SELECT * FROM team_rooms WHERE id=?", (room_id,)).fetchone()
            if not room:
                raise TeamNotFound()
            if room["status"] == "queued":
                raise TeamConflict("نتیجهٔ این اتاق قبلاً به صف مأموریت‌ها فرستاده شده است.")
            if db.execute("SELECT 1 FROM team_runs WHERE room_id=? AND status IN ('queued','running')", (room_id,)).fetchone():
                raise TeamConflict("ابتدا منتظر پایان گفتگو بمانید.")
            if not db.execute("SELECT 1 FROM team_messages WHERE room_id=? AND author_type='agent' LIMIT 1", (room_id,)).fetchone():
                raise TeamConflict("ابتدا باید دست‌کم یک پاسخ واقعی ایجنت ثبت شود.")
            db.execute("INSERT INTO missions VALUES (?,?,?,'planned','normal',?,?)",
                       (mission_id, ("اجرای: " + room["title"])[:120], content, now, now))
            db.execute("UPDATE team_rooms SET status='queued', approved_decision=?, mission_id=?, updated_at=? WHERE id=?",
                       (content, mission_id, now, room_id))
            _audit(db, "created", "mission", mission_id)
            _audit(db, "queued", "team_room", room_id)
            return dict(db.execute("SELECT * FROM missions WHERE id=?", (mission_id,)).fetchone())
