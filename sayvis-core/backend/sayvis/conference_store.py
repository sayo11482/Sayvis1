"""Local, source-attributed conference history and opt-in memory snapshots."""
from __future__ import annotations

import json
import os
import sqlite3
import uuid

from .database import Database, _audit, memory_record, memory_revision, timestamp
from .team_store import _pid_alive

ACTIVE = ("queued", "running", "summarizing")
MAX_SESSIONS = 100
MAX_ANSWERS = 20


class ConferenceNotFound(Exception):
    pass


class ConferenceConflict(Exception):
    pass


def _answer(row) -> dict:
    result = dict(row)
    result["usage"] = json.loads(result.pop("usage_json"))
    return result


def _session(row) -> dict:
    result = dict(row)
    result["selected_memories"] = json.loads(result["selected_memories"])
    result["summary_sources"] = json.loads(result["summary_sources"])
    result["pending_summary_sources"] = json.loads(result["pending_summary_sources"])
    result["summary_usage"] = json.loads(result["summary_usage"])
    result["cancel_requested"] = bool(result["cancel_requested"])
    result["summary_clipped"] = bool(result["summary_clipped"])
    result.pop("owner_pid", None)
    return result


class ConferenceStore:
    def __init__(self, database: Database):
        self.db = database
        # Never replay billable work after a crash/restart.
        with self.db.connect() as db:
            for row in db.execute("SELECT id, owner_pid FROM conference_sessions WHERE status IN ('queued','running','summarizing')").fetchall():
                if not _pid_alive(row["owner_pid"]):
                    db.execute("""UPDATE conference_sessions SET status='interrupted', error=?, updated_at=?,
                        pending_summary_sources='[]', pending_summary_provider='' WHERE id=?""",
                        ("سرور متوقف شد؛ اجرا تکرار نشد. وضعیت سرویس‌های بیرونی را بررسی کنید.", timestamp(), row["id"]))
                    db.execute("UPDATE conference_answers SET status='cancelled', error=?, updated_at=? WHERE session_id=? AND status IN ('pending','running')",
                               ("وضعیت نهایی نامشخص است؛ اجرای قبلی خودکار تکرار نشد.", timestamp(), row["id"]))

    def list(self) -> list[dict]:
        with self.db.connect() as db:
            rows = db.execute("""SELECT c.*, (SELECT COUNT(*) FROM conference_answers a
                WHERE a.session_id=c.id) AS answer_count FROM conference_sessions c
                ORDER BY c.updated_at DESC, c.rowid DESC LIMIT 100""").fetchall()
            return [_session(row) for row in rows]

    def get(self, session_id: str) -> dict:
        with self.db.connect() as db:
            row = db.execute("SELECT * FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not row:
                raise ConferenceNotFound()
            result = _session(row)
            result["answers"] = [_answer(answer) for answer in db.execute(
                "SELECT * FROM conference_answers WHERE session_id=? ORDER BY rowid", (session_id,))]
            return result

    def create(self, question: str, category: str, memory_ids: list[str], memory_revisions: dict[str, str], providers: list[dict], validate_context) -> dict:
        session_id, now = str(uuid.uuid4()), timestamp()
        try:
            with self.db.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT COUNT(*) FROM conference_sessions").fetchone()[0] >= MAX_SESSIONS:
                    raise ConferenceConflict("ظرفیت تاریخچهٔ کنفرانس پر است؛ ابتدا یک جلسه را حذف کنید.")
                memories = []
                for mid in memory_ids:
                    row = db.execute("SELECT id,title,content,kind,source FROM memories WHERE id=?", (mid,)).fetchone()
                    if not row:
                        raise ConferenceConflict("یکی از حافظه‌های انتخاب‌شده دیگر وجود ندارد؛ حافظه‌ها را تازه کنید.")
                    if memory_revision(row) != memory_revisions.get(mid):
                        raise ConferenceConflict("یکی از حافظه‌های انتخاب‌شده تغییر کرده است؛ حافظه‌ها را تازه و دوباره بازبینی کنید.")
                    memories.append(dict(row))
                # The displayed content revision, validation and snapshot are
                # checked in the same transaction. A concurrent edit cannot
                # silently change what an already-consented run will send.
                validate_context(memories)
                # A manual-only session is immediately ready for imports;
                # it does not start an inference worker or contact a service.
                initial_status = "queued" if providers else "completed"
                db.execute("""INSERT INTO conference_sessions
                    (id,question,category,selected_memories,status,owner_pid,created_at,updated_at)
                    VALUES (?,?,?,?,?,?,?,?)""",
                    (session_id, question, category, json.dumps(memories, ensure_ascii=False), initial_status, os.getpid(), now, now))
                db.executemany("""INSERT INTO conference_answers
                    (id,session_id,source_id,source_label,source_kind,model_label,status,created_at,updated_at)
                    VALUES (?,?,?,?,?,?, 'pending',?,?)""", [
                    (str(uuid.uuid4()), session_id, p["id"], p["label"], p["kind"], p.get("model", ""), now, now)
                    for p in providers
                ])
                _audit(db, "started", "conference", session_id)
        except sqlite3.IntegrityError as exc:
            raise ConferenceConflict("یک کنفرانس دیگر در حال اجراست؛ ابتدا آن را تمام یا متوقف کنید.") from exc
        return self.get(session_id)

    def start_run(self, session_id: str) -> bool:
        with self.db.connect() as db:
            changed = db.execute("UPDATE conference_sessions SET status='running', updated_at=? WHERE id=? AND status='queued'",
                                 (timestamp(), session_id))
            return bool(changed.rowcount)

    def cancelled(self, session_id: str) -> bool:
        with self.db.connect() as db:
            row = db.execute("SELECT cancel_requested FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            return not row or bool(row[0])

    def cancel(self, session_id: str) -> None:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not row:
                raise ConferenceNotFound()
            if row[0] not in ACTIVE:
                raise ConferenceConflict("این جلسه در حال اجرا نیست.")
            db.execute("UPDATE conference_sessions SET cancel_requested=1, updated_at=? WHERE id=?", (timestamp(), session_id))
            _audit(db, "cancel_requested", "conference", session_id)

    def claim_answer(self, session_id: str, answer_id: str) -> bool:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT cancel_requested,status FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not row or row[0] or row[1] != "running":
                return False
            changed = db.execute("UPDATE conference_answers SET status='running', updated_at=? WHERE id=? AND session_id=? AND status='pending'",
                                 (timestamp(), answer_id, session_id))
            return bool(changed.rowcount)

    def save_answer(self, session_id: str, answer_id: str, *, status: str, content: str = "", model: str = "", error: str = "", usage: dict | None = None) -> None:
        if status not in ("success", "error", "cancelled"):
            raise ValueError("Invalid answer state")
        with self.db.connect() as db:
            db.execute("""UPDATE conference_answers SET status=?, content=?, model_label=?, error=?, usage_json=?, updated_at=?
                       WHERE session_id=? AND id=? AND status='running'""",
                       (status, content, model, error, json.dumps(usage or {}), timestamp(), session_id, answer_id))
            db.execute("UPDATE conference_sessions SET updated_at=? WHERE id=?", (timestamp(), session_id))

    def finish_run(self, session_id: str, error: str = "") -> None:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status,cancel_requested FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not row or row[0] not in ("queued", "running"):
                return
            db.execute("UPDATE conference_answers SET status='cancelled', error=?, updated_at=? WHERE session_id=? AND status IN ('pending','running')",
                       ("این بخش شروع نشد یا نتیجهٔ آن نامشخص است.", timestamp(), session_id))
            counts = {item[0]: item[1] for item in db.execute(
                "SELECT status,COUNT(*) FROM conference_answers WHERE session_id=? GROUP BY status", (session_id,))}
            if row[1]:
                status = "cancelled"
            elif counts.get("success", 0) and not (counts.get("error", 0) or counts.get("cancelled", 0) or error):
                status = "completed"
            elif counts.get("success", 0):
                status = "partial"
            else:
                status = "failed"
            db.execute("UPDATE conference_sessions SET status=?, error=?, updated_at=? WHERE id=?", (status, error, timestamp(), session_id))
            _audit(db, "finished", "conference", session_id)

    def add_import(self, session_id: str, source_label: str, model_label: str, content: str) -> dict:
        answer_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            session = db.execute("SELECT status,summary_status FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not session:
                raise ConferenceNotFound()
            if session[0] in ACTIVE:
                raise ConferenceConflict("تا پایان اجرای جلسه صبر کنید.")
            if db.execute("SELECT COUNT(*) FROM conference_answers WHERE session_id=?", (session_id,)).fetchone()[0] >= MAX_ANSWERS:
                raise ConferenceConflict("در هر جلسه حداکثر ۲۰ پاسخ ثبت می‌شود.")
            db.execute("""INSERT INTO conference_answers
                (id,session_id,source_id,source_label,source_kind,model_label,status,content,created_at,updated_at)
                VALUES (?,?,'manual',?,'manual',?,'success',?,?,?)""",
                (answer_id, session_id, source_label, model_label, content, now, now))
            db.execute("""UPDATE conference_sessions SET updated_at=?, summary_status=
                CASE WHEN summary_status='current' THEN 'stale' ELSE summary_status END WHERE id=?""", (now, session_id))
            _audit(db, "imported", "conference", session_id)
        return self.get(session_id)

    def prepare_summary(self, session_id: str, answer_ids: list[str], *, provider: str = "local", validate_context=None) -> dict:
        if provider not in ("local", "arena"):
            raise ValueError("Invalid summary provider")
        try:
            with self.db.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("SELECT status,question FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
                if not row:
                    raise ConferenceNotFound()
                if row[0] in ACTIVE:
                    raise ConferenceConflict("تا پایان اجرای فعلی صبر کنید.")
                answers = []
                for aid in answer_ids:
                    answer = db.execute("""SELECT id,source_label,source_kind,model_label,content FROM conference_answers
                                           WHERE session_id=? AND id=? AND status='success'""", (session_id, aid)).fetchone()
                    if not answer:
                        raise ConferenceConflict("یکی از پاسخ‌های انتخاب‌شده در دسترس نیست.")
                    answers.append(dict(answer))
                # For external synthesis, compare precisely what the owner saw
                # and build the outbound text while the transaction holds the
                # selected rows stable. No network request is made here.
                if validate_context is not None:
                    validate_context(row[1], answers)
                db.execute("""UPDATE conference_sessions SET status='summarizing', cancel_requested=0, owner_pid=?,
                    pending_summary_sources=?, pending_summary_provider=?,
                    summary_status=CASE WHEN summary<>'' THEN 'stale' ELSE 'none' END,
                    error='', updated_at=? WHERE id=?""",
                    (os.getpid(), json.dumps(answer_ids), provider, timestamp(), session_id))
                _audit(db, "started", "conference_summary", session_id)
        except sqlite3.IntegrityError as exc:
            raise ConferenceConflict("یک کنفرانس دیگر در حال اجراست.") from exc
        return self.get(session_id)

    def finish_summary(self, session_id: str, *, text: str = "", model: str = "", clipped: bool = False,
                       warning: str = "", usage: dict | None = None, error: str = "") -> None:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status,cancel_requested,summary_status,pending_summary_provider FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not row or row[0] != "summarizing":
                return
            provider = row[3] or "local"
            if row[1]:
                # A sent cloud request can still finish or be charged upstream.
                message = ("جمع‌بندی متوقف شد؛ درخواست Arena ممکن است در سرویس ادامه داشته یا هزینه داشته باشد."
                           if provider == "arena" else "جمع‌بندی متوقف شد؛ مدل محلی ممکن است پاسخ فعلی را تکمیل کرده باشد.")
                db.execute("""UPDATE conference_sessions SET status='cancelled', pending_summary_sources='[]',
                    pending_summary_provider='', summary_status=CASE WHEN summary<>'' THEN 'stale' ELSE 'none' END,
                    error=?, updated_at=? WHERE id=?""", (message, timestamp(), session_id))
            elif error:
                db.execute("""UPDATE conference_sessions SET status='partial', pending_summary_sources='[]',
                    pending_summary_provider='', summary_status='failed', error=?, updated_at=? WHERE id=?""",
                    (error, timestamp(), session_id))
            else:
                has_error = db.execute("SELECT 1 FROM conference_answers WHERE session_id=? AND status IN ('error','cancelled') LIMIT 1", (session_id,)).fetchone()
                status = 'partial' if has_error else 'completed'
                db.execute("""UPDATE conference_sessions SET status=?, summary=?, summary_model=?, summary_provider=?,
                    summary_clipped=?, summary_warning=?, summary_usage=?, summary_sources=pending_summary_sources,
                    pending_summary_sources='[]', pending_summary_provider='', summary_status='current', error='', updated_at=? WHERE id=?""",
                    (status, text, model, provider, int(clipped), warning, json.dumps(usage or {}), timestamp(), session_id))
            _audit(db, "finished", "conference_summary", session_id)

    def remember(self, session_id: str, source_id: str, title: str, content: str) -> dict:
        memory_id, now = str(uuid.uuid4()), timestamp()
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT summary,summary_status,summary_model,summary_sources,summary_provider FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not row:
                raise ConferenceNotFound()
            provenance = {"session_id": session_id, "source_id": source_id}
            if source_id == "summary":
                if not row[0] or row[1] != "current":
                    raise ConferenceConflict("جمع‌بندی فعلی برای ثبت در حافظه آماده نیست.")
                references = []
                for answer_id in json.loads(row[3]):
                    answer = db.execute("""SELECT id,source_label,source_kind,model_label FROM conference_answers
                                         WHERE id=? AND session_id=? AND status='success'""", (answer_id, session_id)).fetchone()
                    if answer:
                        references.append(dict(answer))
                label = "جمع‌بندی Arena API" if row[4] == "arena" else "جمع‌بندی محلی"
                provenance.update({"kind": "summary", "label": label, "provider": row[4], "model": row[2], "references": references})
            else:
                answer = db.execute("""SELECT source_label,source_kind,model_label FROM conference_answers
                                     WHERE id=? AND session_id=? AND status='success'""", (source_id, session_id)).fetchone()
                if not answer:
                    raise ConferenceConflict("منبع انتخاب‌شده پیدا نشد.")
                provenance.update({"kind": answer["source_kind"], "label": answer["source_label"], "model": answer["model_label"]})
            # Snapshot readable attribution before an owner can delete the
            # conference. Manual labels remain explicitly unverified claims.
            source = "conference:" + json.dumps(provenance, ensure_ascii=False, separators=(",", ":"))
            db.execute("INSERT INTO memories VALUES (?,?,?,'note',?,?,?)", (memory_id, title, content, source, now, now))
            _audit(db, "created", "memory", memory_id)
        with self.db.connect() as db:
            return memory_record(db.execute("SELECT * FROM memories WHERE id=?", (memory_id,)).fetchone())

    def delete(self, session_id: str) -> None:
        with self.db.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status FROM conference_sessions WHERE id=?", (session_id,)).fetchone()
            if not row:
                raise ConferenceNotFound()
            if row[0] in ACTIVE:
                raise ConferenceConflict("ابتدا اجرای جلسه را متوقف کنید.")
            db.execute("DELETE FROM conference_sessions WHERE id=?", (session_id,))
            _audit(db, "deleted", "conference", session_id)
