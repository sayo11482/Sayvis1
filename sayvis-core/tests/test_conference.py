import json
import os
import sqlite3
import sys
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.backup import create_backup, restore_backup  # noqa: E402
from sayvis.config import Settings  # noqa: E402
from sayvis.conference_providers import ProviderError, ProviderResult  # noqa: E402
import sayvis.conference_api as api_module  # noqa: E402
import sayvis.conference_providers as providers  # noqa: E402

TOKEN = "conference-test-setup-token-long-enough"
PASSWORD = "conference-test-password-long-enough"
ENV_KEYS = ["SAYVIS_CONFERENCE_CLOUD", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY", "ARENA_API_KEY",
            "SAYVIS_CONFERENCE_ARENA_MODEL", "SAYVIS_CONFERENCE_OPENAI_MODEL", "SAYVIS_CONFERENCE_CLAUDE_MODEL", "SAYVIS_CONFERENCE_GROK_MODEL",
            "SAYVIS_CONFERENCE_GEMINI_MODEL", "SAYVIS_OPENMAUSBOT_ENABLE", "SAYVIS_OPENMAUSBOT_PORT",
            "SAYVIS_OPENMAUSBOT_BOT_ID", "OPENMAUSBOT_TOKEN"]


class FakeModel:
    context = 3072

    def __init__(self):
        self.calls = []

    def status(self):
        return {"available": True, "model_label": "local test double", "offline": True}

    def reserve(self):
        class Reservation:
            label = "local test double"
            model_id = "test"
            def release(self):
                pass
        return Reservation()

    def complete(self, system, prompt):
        self.calls.append((system, prompt))
        return "خروجی آزمایشی محلی؛ نیازمند بررسی"


@pytest.fixture
def conference(tmp_path, monkeypatch):
    for key in ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    settings = Settings(database_path=tmp_path / "conference.db", setup_token=TOKEN, secure_cookie=False)
    app = create_app(settings)
    fake = FakeModel()
    app.state.conference_runner.model = fake
    with TestClient(app) as client:
        response = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": PASSWORD, "setup_token": TOKEN})
        assert response.status_code == 201
        yield client, {"X-CSRF-Token": response.json()["csrf"]}, fake, settings


def enable_openai(monkeypatch):
    monkeypatch.setenv("SAYVIS_CONFERENCE_CLOUD", "1")
    monkeypatch.setenv("OPENAI_API_KEY", "test-secret-never-returned")
    monkeypatch.setenv("SAYVIS_CONFERENCE_OPENAI_MODEL", "test-model")


def start(client, headers, *, question="این متن را تحلیل کن", category="persian", selected=None, memory_ids=None, consent=False, agent_consent=False):
    ids = memory_ids or []
    current = {item["id"]: item["revision"] for item in client.get("/api/memories").json()}
    return client.post("/api/conference/sessions", headers=headers, json={
        "question": question, "category": category, "providers": selected or ["local"],
        "memory_ids": ids, "memory_revisions": {ident: current[ident] for ident in ids},
        "external_consent": consent, "agent_consent": agent_consent,
    })


def wait(client, ident):
    until = time.monotonic() + 5
    while time.monotonic() < until:
        response = client.get(f"/api/conference/sessions/{ident}")
        assert response.status_code == 200
        data = response.json()
        if data["status"] not in ("queued", "running", "summarizing"):
            return data
        time.sleep(.01)
    raise AssertionError("conference worker did not finish")


def test_auth_consent_status_and_no_implicit_network(conference, monkeypatch):
    client, headers, _, settings = conference
    monkeypatch.setattr(providers.http.client, "HTTPSConnection", lambda *a, **k: pytest.fail("unexpected network"))
    status = client.get("/api/conference/providers").json()
    assert status["providers"][0]["configured"] is True
    assert not any(p["configured"] for p in status["providers"] if p["kind"] != "local")
    assert {p["name"] for p in status["projects"]} >= {"OpenMausBot", "MuseBot", "OpenClaw", "smolagents"}
    for participant in status["providers"]:
        assert set(participant["assignments"]) == {"persian", "code", "decision"}
        assert participant["assignments"]["code"] != participant["assignments"]["decision"]
        system, _ = api_module.make_prompt("code", "x", [], participant["id"])
        assert participant["assignments"]["code"] in system
    payload = {"question": "یک متن", "providers": ["local"]}
    assert client.post("/api/conference/sessions", json=payload).status_code == 403
    assert start(client, headers, selected=["openai"], consent=True).status_code == 409
    enable_openai(monkeypatch)
    configured = client.get("/api/conference/providers").json()
    assert next(p for p in configured["providers"] if p["id"] == "openai")["configured"]
    assert "test-secret" not in json.dumps(configured)
    assert start(client, headers, selected=["openai"]).status_code == 403
    assert client.get("/api/conference/sessions").json() == []
    # The unsafe embedded preview is never authorized for cloud or agents.
    demo = Settings(database_path=settings.database_path, demo_header_session=True)
    assert not next(p for p in providers.catalogue(demo, FakeModel()) if p["id"] == "openai")["configured"]
    client.cookies.clear()
    assert client.get("/api/conference/providers").status_code == 401
    assert client.get("/api/conference/sessions").status_code == 401


def test_decision_category_remains_compatible_and_general(conference):
    client, headers, fake, _ = conference
    question = "برای برنامه‌ریزی یک پروژه گزینه‌ها را مقایسه کن"
    response = start(client, headers, question=question, category="decision")
    assert response.status_code == 202
    session = wait(client, response.json()["id"])
    assert session["category"] == "decision" and session["question"] == question
    assert session["status"] == "completed"
    assert "تصمیم نهایی را به انسان واگذار کن" in fake.calls[0][0]
    assert "توصیهٔ قطعی مالی" not in fake.calls[0][0]
    assert question in fake.calls[0][1]
    assert any(item["id"] == session["id"] and item["category"] == "decision"
               for item in client.get("/api/conference/sessions").json())


def test_independent_responses_import_synthesis_and_reviewed_memory(conference, monkeypatch):
    client, headers, fake, _ = conference
    enable_openai(monkeypatch)
    entered, release = threading.Event(), threading.Event()
    cloud_calls = []
    def fake_cloud(ident, settings, system, prompt):
        cloud_calls.append((ident, system, prompt))
        entered.set()
        assert release.wait(5)
        return ProviderResult("پاسخ مستقل و آزمایشی سرویس", "test-model", {"input_tokens": 11})
    monkeypatch.setattr(api_module, "cloud_complete", fake_cloud)
    chosen = client.post("/api/memories", headers=headers, json={"title": "ترجیح", "content": "پاسخ دقیق و کوتاه", "kind": "preference"}).json()
    hidden = client.post("/api/memories", headers=headers, json={"title": "نباید فرستاده شود", "content": "private-unselected-secret", "kind": "note"}).json()
    response = start(client, headers, selected=["openai", "local"], memory_ids=[chosen["id"]], consent=True)
    assert response.status_code == 202
    rid = response.json()["id"]
    assert entered.wait(5)
    assert client.patch(f"/api/memories/{chosen['id']}", headers=headers, json={"content": "ویرایش بعد از شروع"}).status_code == 200
    release.set()
    session = wait(client, rid)
    assert session["status"] == "completed"
    assert [a["status"] for a in session["answers"]] == ["success", "success"]
    assert [a["source_kind"] for a in session["answers"]] == ["cloud", "local"]
    assert session["answers"][0]["usage"]["input_tokens"] == 11
    for prompt in [cloud_calls[0][2], fake.calls[0][1]]:
        assert "پاسخ دقیق و کوتاه" in prompt
        assert "ویرایش بعد از شروع" not in prompt
        assert "private-unselected-secret" not in prompt
        assert "پاسخ مستقل و آزمایشی سرویس" not in prompt  # no cross-provider sharing
    imported = client.post(f"/api/conference/sessions/{rid}/imports", headers=headers, json={
        "source_label": "Muse یا OpenMausBot", "model_label": "ادعای کاربر", "content": "متنِ کپی‌شده و تأییدنشده از یک ایجنت"})
    assert imported.status_code == 201
    manual = imported.json()["answers"][-1]
    assert manual["source_kind"] == "manual" and manual["model_label"] == "ادعای کاربر"
    ids = [session["answers"][0]["id"], manual["id"]]
    summary = client.post(f"/api/conference/sessions/{rid}/summary", headers=headers, json={"answer_ids": ids})
    assert summary.status_code == 202
    result = wait(client, rid)
    assert result["summary_status"] == "current" and result["summary_sources"] == ids
    assert "متنِ کپی" in fake.calls[-1][1]
    memory = client.post(f"/api/conference/sessions/{rid}/memories", headers=headers, json={
        "source_id": manual["id"], "title": "نکتهٔ بازبینی‌شده", "content": "نسخهٔ اصلاح‌شده توسط مالک"})
    assert memory.status_code == 201
    saved = memory.json()
    assert saved["source"].startswith("conference:") and saved["content"] == "نسخهٔ اصلاح‌شده توسط مالک"
    attribution = json.loads(saved["source"][len("conference:"):])
    assert attribution == {"session_id": rid, "source_id": manual["id"], "kind": "manual", "label": "Muse یا OpenMausBot", "model": "ادعای کاربر"}
    assert len(client.get("/api/memories").json()) == 3
    next_run = start(client, headers, question="به این یادداشت توجه کن", memory_ids=[saved["id"]])
    assert next_run.status_code == 202
    wait(client, next_run.json()["id"])
    assert "نسخهٔ اصلاح‌شده توسط مالک" in fake.calls[-1][1]
    assert '"kind": "manual"' in fake.calls[-1][1] and "Muse یا OpenMausBot" in fake.calls[-1][1]
    assert rid not in fake.calls[-1][1]  # attribution goes out, local database IDs do not
    assert hidden["content"] not in fake.calls[-1][1]
    audit = json.dumps(client.get("/api/activity").json(), ensure_ascii=False)
    assert "private-unselected-secret" not in audit and "متنِ کپی" not in audit


def test_context_limits_validation_and_body_bounds(conference):
    client, headers, fake, _ = conference
    too_long = start(client, headers, question="آ" * 4000)
    assert too_long.status_code == 409
    assert not fake.calls and client.get("/api/conference/sessions").json() == []
    invalid = client.post("/api/conference/sessions", headers=headers, json={
        "question": "abc", "providers": ["local"], "url": "http://127.0.0.1/"})
    assert invalid.status_code == 422 and "127.0.0.1" not in invalid.text
    assert start(client, headers, selected=["local", "local"]).status_code == 422
    huge = client.post("/api/conference/sessions", headers={**headers, "Content-Type": "application/json"}, content=json.dumps({"question": "a" * 100_001}))
    assert huge.status_code == 413


def test_cancellation_is_best_effort_and_prevents_next_provider(conference, monkeypatch):
    client, headers, fake, _ = conference
    enable_openai(monkeypatch)
    entered, release = threading.Event(), threading.Event()
    def slow(*args):
        entered.set()
        assert release.wait(5)
        return ProviderResult("answer already in flight", "model", {})
    monkeypatch.setattr(api_module, "cloud_complete", slow)
    response = start(client, headers, selected=["openai", "local"], consent=True)
    ident = response.json()["id"]
    assert entered.wait(5)
    assert client.post(f"/api/conference/sessions/{ident}/cancel", headers=headers, json={}).status_code == 200
    release.set()
    result = wait(client, ident)
    assert result["status"] == "cancelled"
    assert result["answers"][0]["status"] == "success"
    assert result["answers"][1]["status"] == "cancelled"
    assert not fake.calls


def test_manual_import_marks_summary_stale_and_delete_preserves_approved_memory(conference):
    client, headers, _, _ = conference
    rid = start(client, headers).json()["id"]
    initial = wait(client, rid)
    first = initial["answers"][0]
    assert client.post(f"/api/conference/sessions/{rid}/summary", headers=headers, json={"answer_ids": [first["id"]]}).status_code == 202
    result = wait(client, rid)
    assert result["summary_status"] == "current"
    memory = client.post(f"/api/conference/sessions/{rid}/memories", headers=headers,
                         json={"source_id": "summary", "title": "خلاصه", "content": "بازبینی شده"})
    assert memory.status_code == 201
    source = json.loads(memory.json()["source"][len("conference:"):])
    assert source["kind"] == "summary" and source["model"] == "local test double"
    assert source["references"][0]["id"] == first["id"] and source["references"][0]["source_kind"] == "local"
    imported = client.post(f"/api/conference/sessions/{rid}/imports", headers=headers,
                           json={"source_label": "Manus", "content": "پاسخ دستی"})
    assert imported.json()["summary_status"] == "stale"
    assert client.post(f"/api/conference/sessions/{rid}/memories", headers=headers,
                       json={"source_id": "summary", "title": "قدیمی", "content": "متن"}).status_code == 409
    assert client.request("DELETE", f"/api/conference/sessions/{rid}", headers=headers, json={}).status_code == 200
    assert client.get(f"/api/conference/sessions/{rid}").status_code == 404
    retained = client.get("/api/memories").json()[0]
    assert retained["id"] == memory.json()["id"]
    assert json.loads(retained["source"][len("conference:"):])["references"][0]["source_label"] == first["source_label"]


def test_schema_two_migrates_and_backups_keep_conferences(conference, tmp_path):
    client, headers, _, settings = conference
    client.post("/api/memories", headers=headers, json={"title": "قدیمی", "content": "حفظ شود", "kind": "note"})
    with sqlite3.connect(settings.database_path) as db:
        db.execute("DROP TABLE conference_answers")
        db.execute("DROP TABLE conference_sessions")
        db.execute("PRAGMA user_version=2")
    old_backup = tmp_path / "v2.sqlite3"
    create_backup(settings.database_path, old_backup)
    migrated = create_app(settings)
    with TestClient(migrated) as second:
        assert second.post("/api/auth/login", json={"username": "owner", "password": PASSWORD}).status_code == 200
        assert second.get("/api/memories").json()[0]["content"] == "حفظ شود"
    with sqlite3.connect(settings.database_path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 5
    create_backup(settings.database_path, tmp_path / "v4.sqlite3")
    with sqlite3.connect(settings.database_path) as db:
        db.execute("DROP TABLE conference_answers")
    with pytest.raises(ValueError, match="complete"):
        create_backup(settings.database_path, tmp_path / "invalid.sqlite3")


def test_interrupted_run_is_not_replayed(conference, monkeypatch):
    client, headers, _, settings = conference
    rid = start(client, headers).json()["id"]
    wait(client, rid)
    with sqlite3.connect(settings.database_path) as db:
        db.execute("UPDATE conference_sessions SET status='running', owner_pid=2147483646 WHERE id=?", (rid,))
        db.execute("UPDATE conference_answers SET status='running' WHERE session_id=?", (rid,))
    monkeypatch.setattr("sayvis.conference_store._pid_alive", lambda pid: False)
    restarted = create_app(settings)
    with TestClient(restarted) as second:
        second.post("/api/auth/login", json={"username": "owner", "password": PASSWORD})
        result = second.get(f"/api/conference/sessions/{rid}").json()
        assert result["status"] == "interrupted" and result["answers"][0]["status"] == "cancelled"


@pytest.mark.parametrize("ident,key_env,model_env,response", [
    ("arena", "ARENA_API_KEY", "SAYVIS_CONFERENCE_ARENA_MODEL", {"choices": [{"message": {"content": "ok-arena"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 4, "completion_tokens": 5}}),
    ("openai", "OPENAI_API_KEY", "SAYVIS_CONFERENCE_OPENAI_MODEL", {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": "ok-openai"}]}], "usage": {"input_tokens": 4, "output_tokens": 5}}),
    ("grok", "XAI_API_KEY", "SAYVIS_CONFERENCE_GROK_MODEL", {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": "ok-grok"}]}]}),
    ("claude", "ANTHROPIC_API_KEY", "SAYVIS_CONFERENCE_CLAUDE_MODEL", {"content": [{"type": "text", "text": "ok-claude"}], "stop_reason": "end_turn"}),
    ("gemini", "GEMINI_API_KEY", "SAYVIS_CONFERENCE_GEMINI_MODEL", {"candidates": [{"content": {"parts": [{"text": "ok-gemini"}]}, "finishReason": "STOP"}], "usageMetadata": {"promptTokenCount": 12}}),
])
def test_cloud_wire_contracts_are_bounded_and_do_not_put_keys_in_url(tmp_path, monkeypatch, ident, key_env, model_env, response):
    monkeypatch.setenv("SAYVIS_CONFERENCE_CLOUD", "1")
    monkeypatch.setenv(key_env, "fake-test-key")
    monkeypatch.setenv(model_env, "valid-test-model")
    sent = []
    def fake_http(host, path, headers, payload):
        sent.append((host, path, headers, payload))
        return response
    monkeypatch.setattr(providers, "_https_json", fake_http)
    result = providers.cloud_complete(ident, Settings(database_path=tmp_path / "unused"), "system", "nonsecret synthetic task")
    assert result.text == f"ok-{ident}" and result.model == "valid-test-model"
    host, path, headers, payload = sent[0]
    assert host == providers.CLOUDS[ident]["host"] and "fake-test-key" not in path
    assert "nonsecret synthetic task" not in path
    assert "fake-test-key" in json.dumps(headers)
    assert "fake-test-key" not in json.dumps(payload)
    if ident in ("openai", "grok"):
        assert payload["store"] is False and payload["max_output_tokens"] == providers.MAX_OUTPUT_TOKENS
    if ident == "arena":
        assert host == "api.arena.ai" and path == "/v1/chat/completions"
        assert headers["Authorization"] == "Bearer fake-test-key"
        assert payload["max_tokens"] == providers.MAX_OUTPUT_TOKENS and "tools" not in payload
        assert result.usage == {"input_tokens": 4, "output_tokens": 5}
    if ident == "claude":
        assert payload["max_tokens"] == providers.MAX_OUTPUT_TOKENS
    if ident == "gemini":
        assert payload["generationConfig"]["maxOutputTokens"] == providers.MAX_OUTPUT_TOKENS


def test_invalid_cloud_config_and_truncation(tmp_path, monkeypatch):
    settings = Settings(database_path=tmp_path / "db")
    monkeypatch.setenv("SAYVIS_CONFERENCE_CLOUD", "1")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("SAYVIS_CONFERENCE_OPENAI_MODEL", "../../evil")
    with pytest.raises(ProviderError):
        providers.cloud_complete("openai", settings, "system", "prompt")
    monkeypatch.setenv("SAYVIS_CONFERENCE_OPENAI_MODEL", "model-name")
    monkeypatch.setattr(providers, "_https_json", lambda *a: {"status": "incomplete", "output": [{"type": "message", "content": [{"type": "output_text", "text": "partial"}]}]})
    result = providers.cloud_complete("openai", settings, "system", "prompt")
    assert result.text == "partial" and result.warning


MAUS_TOKEN = "omb_sess_" + "A" * 43  # synthetic, never a real credential
MAUS_CLIENT_SESSION = {"kind": "session", "via": "bearer", "scopes": ["client"]}


def configure_maus(monkeypatch):
    for key, value in {"SAYVIS_OPENMAUSBOT_ENABLE": "1", "SAYVIS_OPENMAUSBOT_PORT": "8799",
                       "SAYVIS_OPENMAUSBOT_BOT_ID": "bot-1", "OPENMAUSBOT_TOKEN": MAUS_TOKEN}.items():
        monkeypatch.setenv(key, value)


def maus_task(ident="fresh-1", **changes):
    return {"threadId": ident, "approvalMode": "ask", "autoApprove": False, "alwaysAllow": [],
            "busy": False, "activity": "idle", "modelSelection": {"model": "user-configured"}, **changes}


def maus_bot(**changes):
    return {"id": "bot-1", "threadId": "old", "approvalMode": "ask", "autoApprove": False, "alwaysAllow": [],
            "tasks": [{"threadId": "old", "busy": False, "activity": "idle"}], **changes}


def maus_fleet(bot, *, queues=None, groups=None):
    return {"bots": [bot], "botQueuedMessages": {} if queues is None else queues,
            "groups": [] if groups is None else groups}


def test_openmaus_opt_in_contract_never_auto_approves(tmp_path, monkeypatch):
    configure_maus(monkeypatch)
    bot, task = maus_bot(), maus_task()
    calls = []

    def fake_loopback(port, path, token="", payload=None):
        calls.append((port, path, token, payload))
        if path == "/api/health":
            return {"app": "openmausbot"}
        if path == "/api/auth/session":
            return MAUS_CLIENT_SESSION
        if path == "/api/bots?messages=0":
            if any(call[1].endswith("/tasks") for call in calls):
                return maus_fleet({**bot, "threadId": task["threadId"], "tasks": [task, *bot["tasks"]]})
            return maus_fleet(bot)
        if path == "/api/bots/bot-1/tasks":
            return {"task": task}
        if path == "/api/bots/bot-1/messages":
            return {"ok": True, "threadId": task["threadId"]}
        if path == "/api/threads/fresh-1/messages?limit=20":
            return {"messages": [{"role": "bot", "kind": "text", "text": "پاسخ آزمایشی"}]}
        pytest.fail(f"unexpected endpoint {path}")

    monkeypatch.setattr(providers, "_loopback_json", fake_loopback)
    result = providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "synthetic prompt", timeout=1)
    assert result.text == "پاسخ آزمایشی" and result.model == "user-configured"
    assert calls[0] == (8799, "/api/health", "", None)
    assert calls[1][:3] == (8799, "/api/auth/session", MAUS_TOKEN)
    assert all(MAUS_TOKEN not in path for _, path, _, _ in calls)
    assert not any("approv" in path for _, path, _, _ in calls)
    assert next(call for call in calls if call[1].endswith("/messages"))[3]["threadId"] == "fresh-1"
    bot["approvalMode"] = "auto"
    calls.clear()
    with pytest.raises(ProviderError, match="Ask"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "prompt", timeout=1)
    assert not any(call[1].endswith("/tasks") for call in calls)
    demo = Settings(database_path=tmp_path / "db", demo_header_session=True)
    with pytest.raises(ProviderError):
        providers.openmaus_complete(demo, "system", "prompt", timeout=1)


@pytest.mark.parametrize("session", [
    {"kind": "loopback", "scopes": ["admin", "client"]},
    {"kind": "session", "via": "cookie", "scopes": ["client"]},
    {"kind": "session", "via": "bearer", "scopes": ["admin", "client"]},
    {"kind": "session", "via": "bearer", "scopes": []},
    {},
])
def test_openmaus_rejects_non_client_sessions_before_reading_fleet(tmp_path, monkeypatch, session):
    configure_maus(monkeypatch)
    paths = []
    def loopback(port, path, token="", payload=None):
        paths.append(path)
        if path == "/api/health": return {"app": "openmausbot"}
        if path == "/api/auth/session": return session
        pytest.fail(f"Invalid session reached {path}")
    monkeypatch.setattr(providers, "_loopback_json", loopback)
    with pytest.raises(ProviderError, match="نشست محدود"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private prompt")
    assert paths == ["/api/health", "/api/auth/session"]


def test_openmaus_rejects_arbitrary_bearer_before_contact(tmp_path, monkeypatch):
    configure_maus(monkeypatch)
    monkeypatch.setenv("OPENMAUSBOT_TOKEN", "not-a-paired-session")
    monkeypatch.setattr(providers, "_loopback_json", lambda *a, **k: pytest.fail("invalid bearer contacted server"))
    with pytest.raises(ProviderError, match="تنظیم"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private prompt")


@pytest.mark.parametrize("bot_changes,queues,groups", [
    ({"busy": None}, {}, []),
    ({"busy": True}, {}, []),
    ({"busy": False}, {}, []),  # post-turn shape needs an explicit idle activity
    ({"activity": "idle"}, {}, []),  # fresh shape must omit both bot-level fields
    ({"busy": False, "activity": "working"}, {}, []),
    ({"tasks": []}, {}, []),
    ({"tasks": [{"threadId": "old", "busy": True, "activity": "working"}]}, {}, []),
    ({"tasks": [{"threadId": "old", "busy": False}]}, {}, []),
    ({"tasks": [{"threadId": "old", "busy": False, "activity": "idle"}] * 2}, {}, []),
    ({}, {"old": [{"queueId": "pending"}]}, []),
    ({}, {}, [{"working": True}]),
    ({}, {}, [{}]),
    ({}, {}, [{"working": False}]),  # missing explicit room occupant state
    ({}, {}, [{"working": False, "busyBotId": "bot-1"}]),
])
def test_openmaus_idle_snapshot_fails_closed(bot_changes, queues, groups):
    bot = maus_bot(**bot_changes)
    assert not providers._maus_idle(maus_fleet(bot, queues=queues, groups=groups), bot)


def test_openmaus_idle_allows_documented_fresh_and_explicit_idle_shapes():
    fresh = maus_bot()
    assert providers._maus_idle(maus_fleet(fresh), fresh)
    explicit = maus_bot(busy=False, activity="idle")
    assert providers._maus_idle(maus_fleet(explicit, groups=[{"working": False, "busyBotId": None}]), explicit)
    assert not providers._maus_idle({"groups": []}, fresh)  # missing pending-queue snapshot


@pytest.mark.parametrize("changes", [
    {"approvalMode": "auto"}, {"autoApprove": True}, {"alwaysAllow": ["shell"]},
    {"approvalMode": None}, {"autoApprove": None}, {"alwaysAllow": None},
    {"busy": None}, {"activity": None}, {"activity": "working"},
])
def test_openmaus_rejects_unsafe_or_unknown_new_task_before_prompt(tmp_path, monkeypatch, changes):
    configure_maus(monkeypatch)
    bot, task = maus_bot(), maus_task("fresh", **changes)
    calls = []
    def loopback(port, path, token="", payload=None):
        calls.append((path, token, payload))
        if path == "/api/health": return {"app": "openmausbot"}
        if path == "/api/auth/session": return MAUS_CLIENT_SESSION
        if path == "/api/bots?messages=0": return maus_fleet(bot)
        if path == "/api/bots/bot-1/tasks": return {"task": task}
        pytest.fail(f"Unsafe task unexpectedly reached {path}")
    monkeypatch.setattr(providers, "_loopback_json", loopback)
    with pytest.raises(ProviderError, match="مجوزهای گفت‌وگوی تازه"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private task", timeout=1)
    assert not any(path.endswith("/messages") for path, _, _ in calls)


def test_openmaus_rechecks_actual_task_and_never_transmits_to_unrecognized_service(tmp_path, monkeypatch):
    configure_maus(monkeypatch)
    bot, task = maus_bot(), maus_task("fresh")
    calls = []
    def changed_after_create(port, path, token="", payload=None):
        calls.append((path, token, payload))
        if path == "/api/health": return {"app": "openmausbot"}
        if path == "/api/auth/session": return MAUS_CLIENT_SESSION
        if path == "/api/bots?messages=0":
            if any(p.endswith("/tasks") for p, _, _ in calls):
                return maus_fleet({**bot, "threadId": "fresh", "tasks": [{**task, "approvalMode": "full"}]})
            return maus_fleet(bot)
        if path == "/api/bots/bot-1/tasks": return {"task": task}
        pytest.fail(f"Changed task unexpectedly reached {path}")
    monkeypatch.setattr(providers, "_loopback_json", changed_after_create)
    with pytest.raises(ProviderError, match="تغییر کرده"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private task", timeout=1)
    assert not any(path.endswith("/messages") for path, _, _ in calls)
    calls.clear()
    monkeypatch.setattr(providers, "_loopback_json", lambda port, path, token="", payload=None: calls.append((path, token)) or {"app": "other"})
    with pytest.raises(ProviderError, match="نیست"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private task", timeout=1)
    assert calls == [("/api/health", "")]


@pytest.mark.parametrize("changed", ["bot_policy", "task_removed", "task_busy", "queue", "room", "thread_switch"])
def test_openmaus_rechecks_snapshot_changes_before_message(tmp_path, monkeypatch, changed):
    configure_maus(monkeypatch)
    bot, task = maus_bot(), maus_task("fresh")
    paths = []
    def loopback(port, path, token="", payload=None):
        paths.append(path)
        if path == "/api/health": return {"app": "openmausbot"}
        if path == "/api/auth/session": return MAUS_CLIENT_SESSION
        if path == "/api/bots/bot-1/tasks": return {"task": task}
        if path == "/api/bots?messages=0":
            if "/api/bots/bot-1/tasks" not in paths:
                return maus_fleet(bot)
            current, queues, groups = {**bot, "threadId": "fresh", "tasks": [task, *bot["tasks"]]}, {}, []
            if changed == "bot_policy": current["alwaysAllow"] = ["shell"]
            if changed == "task_removed": current["tasks"] = bot["tasks"]
            if changed == "task_busy": current["tasks"] = [{**task, "busy": True, "activity": "working"}]
            if changed == "queue": queues = {"fresh": [{"queueId": "pending"}]}
            if changed == "room": groups = [{"working": True, "busyBotId": None}]
            if changed == "thread_switch": current["threadId"] = "old"
            return maus_fleet(current, queues=queues, groups=groups)
        pytest.fail(f"Unexpected action after state changed: {path}")
    monkeypatch.setattr(providers, "_loopback_json", loopback)
    with pytest.raises(ProviderError, match="تغییر کرده"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private prompt", timeout=1)
    assert "/api/bots/bot-1/messages" not in paths


@pytest.mark.parametrize("receipt", [
    {"ok": True, "threadId": "fresh", "queued": True},
    {"ok": True, "threadId": "fresh", "steered": True},
    {"ok": True, "threadId": "other"},
    {"threadId": "fresh"},
    {"ok": True, "threadId": "fresh", "queued": None},
    {"ok": True, "threadId": "fresh", "steered": "yes"},
])
def test_openmaus_unknown_or_queued_receipt_is_not_success(tmp_path, monkeypatch, receipt):
    configure_maus(monkeypatch)
    bot, task = maus_bot(), maus_task("fresh")
    calls = []
    def loopback(port, path, token="", payload=None):
        calls.append(path)
        if path == "/api/health": return {"app": "openmausbot"}
        if path == "/api/auth/session": return MAUS_CLIENT_SESSION
        if path == "/api/bots?messages=0":
            if "/api/bots/bot-1/tasks" in calls:
                return maus_fleet({**bot, "threadId": "fresh", "tasks": [task, *bot["tasks"]]})
            return maus_fleet(bot)
        if path == "/api/bots/bot-1/tasks": return {"task": task}
        if path == "/api/bots/bot-1/messages": return receipt
        pytest.fail(f"Unexpected poll after ambiguous receipt: {path}")
    monkeypatch.setattr(providers, "_loopback_json", loopback)
    with pytest.raises(ProviderError):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "synthetic prompt", timeout=1)
    assert calls.count("/api/bots/bot-1/messages") == 1


def test_openmaus_pre_cancelled_never_contacts_service(tmp_path, monkeypatch):
    configure_maus(monkeypatch)
    monkeypatch.setattr(providers, "_loopback_json", lambda *a, **k: pytest.fail("cancelled run contacted service"))
    with pytest.raises(ProviderError, match="پیش از اتصال"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private prompt", cancelled=lambda: True)


def test_openmaus_cancel_after_health_never_sends_token(tmp_path, monkeypatch):
    configure_maus(monkeypatch)
    paths = []
    def loopback(port, path, token="", payload=None):
        paths.append((path, token))
        assert path == "/api/health" and token == ""
        return {"app": "openmausbot"}
    monkeypatch.setattr(providers, "_loopback_json", loopback)
    with pytest.raises(ProviderError, match="پیش از ارسال توکن"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "private prompt", cancelled=lambda: bool(paths))
    assert paths == [("/api/health", "")]


def maus_wait_stub(*, active_changes=None, post_error=False, poll_error=False, after_call=None):
    """A realistic fresh task; callers can model stop and network races."""
    bot, task, paths = maus_bot(), maus_task("fresh"), []
    active = {**task, **(active_changes or {})}

    def loopback(port, path, token="", payload=None):
        paths.append(path)
        if after_call:
            after_call(path, paths)
        if path == "/api/health": return {"app": "openmausbot"}
        if path == "/api/auth/session": return MAUS_CLIENT_SESSION
        if path == "/api/bots?messages=0":
            if paths.count(path) == 1:
                return maus_fleet(bot)
            if paths.count(path) == 2:
                return maus_fleet({**bot, "threadId": "fresh", "tasks": [task, *bot["tasks"]]})
            if poll_error:
                raise ProviderError("synthetic connection error")
            return maus_fleet({**bot, "threadId": "fresh", "tasks": [active, *bot["tasks"]]})
        if path == "/api/bots/bot-1/tasks": return {"task": task}
        if path == "/api/bots/bot-1/messages":
            if post_error:
                raise ProviderError("synthetic connection error")
            return {"ok": True, "threadId": "fresh"}
        if path == "/api/threads/fresh/messages?limit=20":
            return {"messages": [{"role": "bot", "kind": "text", "text": "synthetic result"}]}
        pytest.fail(f"Unexpected path {path}")

    return loopback, paths


@pytest.mark.parametrize("stage", ["pre_task", "after_task", "after_send", "during_state", "during_page"])
def test_openmaus_cancellation_does_not_report_success_or_approve(tmp_path, monkeypatch, stage):
    configure_maus(monkeypatch)
    fake, paths = maus_wait_stub()
    monkeypatch.setattr(providers, "_loopback_json", fake)

    def cancelled():
        if stage == "pre_task": return paths.count("/api/bots?messages=0") >= 1
        if stage == "after_task": return "/api/bots/bot-1/tasks" in paths
        if stage == "after_send": return "/api/bots/bot-1/messages" in paths
        if stage == "during_state": return paths.count("/api/bots?messages=0") >= 3
        return "/api/threads/fresh/messages?limit=20" in paths

    with pytest.raises(ProviderError, match="متوقف|توقف"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "synthetic", cancelled=cancelled, timeout=2)
    assert ("/api/bots/bot-1/messages" in paths) == (stage in {"after_send", "during_state", "during_page"})
    if stage == "pre_task":
        assert "/api/bots/bot-1/tasks" not in paths
    if stage == "during_state":
        assert "/api/threads/fresh/messages?limit=20" not in paths
    assert not any("approv" in path or "interrupt" in path for path in paths)


@pytest.mark.parametrize("changes", [
    {"activity": "waiting-on-you", "busy": False},
    {"activity": "dead", "busy": False},
    {"activity": "no-signal", "busy": False},
    {"activity": "idle", "busy": True},
    {"activity": "working", "busy": False},
    {"activity": "idle", "busy": None},
    {"activity": None, "busy": False},
    {"approvalMode": "auto"},
])
def test_openmaus_unknown_or_unsafe_polled_state_is_not_success(tmp_path, monkeypatch, changes):
    configure_maus(monkeypatch)
    fake, paths = maus_wait_stub(active_changes=changes)
    monkeypatch.setattr(providers, "_loopback_json", fake)
    with pytest.raises(ProviderError):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "synthetic", timeout=2)
    assert "/api/bots/bot-1/messages" in paths
    assert "/api/threads/fresh/messages?limit=20" not in paths


@pytest.mark.parametrize("where", ["post", "poll"])
def test_openmaus_connection_failure_after_send_warns_work_may_continue(tmp_path, monkeypatch, where):
    configure_maus(monkeypatch)
    fake, paths = maus_wait_stub(post_error=where == "post", poll_error=where == "poll")
    monkeypatch.setattr(providers, "_loopback_json", fake)
    with pytest.raises(ProviderError, match="ممکن است.*ادامه"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "synthetic", timeout=2)
    assert "/api/bots/bot-1/messages" in paths


def test_openmaus_timeout_ends_polling_without_automatic_remote_stop(tmp_path, monkeypatch):
    configure_maus(monkeypatch)
    class Clock:
        now = 0.0
        sleeps = []
        def monotonic(self): return self.now
        def sleep(self, seconds):
            self.sleeps.append(seconds)
            self.now += seconds
    clock = Clock()
    fake, paths = maus_wait_stub(active_changes={"busy": True, "activity": "working"})
    monkeypatch.setattr(providers, "time", clock)
    monkeypatch.setattr(providers, "_loopback_json", fake)
    with pytest.raises(ProviderError, match="زمان انتظار.*ممکن است"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "synthetic", timeout=1)
    assert clock.sleeps == [1]
    assert "/api/threads/fresh/messages?limit=20" in paths
    assert not any("interrupt" in path for path in paths)


def test_openmaus_slow_state_poll_past_deadline_is_not_success(tmp_path, monkeypatch):
    configure_maus(monkeypatch)
    class Clock:
        now = 0.0
        def monotonic(self): return self.now
        def sleep(self, _seconds): pytest.fail("must not sleep after deadline")
    clock = Clock()
    def after_call(path, paths):
        if path == "/api/bots?messages=0" and paths.count(path) == 3:
            clock.now = 2.0  # a request itself can overrun the polling deadline
    fake, paths = maus_wait_stub(after_call=after_call)
    monkeypatch.setattr(providers, "time", clock)
    monkeypatch.setattr(providers, "_loopback_json", fake)
    with pytest.raises(ProviderError, match="زمان انتظار"):
        providers.openmaus_complete(Settings(database_path=tmp_path / "db"), "system", "synthetic", timeout=1)
    assert "/api/threads/fresh/messages?limit=20" not in paths


def test_manual_only_session_needs_no_model_and_never_starts_a_provider(conference, monkeypatch):
    client, headers, fake, _ = conference
    monkeypatch.setattr(providers.http.client, "HTTPSConnection", lambda *a, **k: pytest.fail("unexpected network"))
    monkeypatch.setattr(providers, "_loopback_json", lambda *a, **k: pytest.fail("unexpected agent call"))
    monkeypatch.setattr(fake, "status", lambda: {"available": False})
    result = client.post("/api/conference/sessions", headers=headers, json={
        "question": "پرسش برای بررسی دستی", "category": "decision", "providers": [], "memory_ids": []})
    assert result.status_code == 202
    session = result.json()
    assert session["status"] == "completed" and session["answers"] == [] and fake.calls == []
    imported = client.post(f"/api/conference/sessions/{session['id']}/imports", headers=headers,
                           json={"source_label": "Manus", "content": "پاسخ واردشده توسط مالک"})
    assert imported.status_code == 201 and imported.json()["answers"][0]["source_kind"] == "manual"
    saved = client.post(f"/api/conference/sessions/{session['id']}/memories", headers=headers,
                        json={"source_id": imported.json()["answers"][0]["id"], "title": "بازبینی", "content": "متن تأییدشده"})
    assert saved.status_code == 201 and json.loads(saved.json()["source"][11:])["kind"] == "manual"
    assert fake.calls == []


def test_consent_is_bound_to_memory_content_and_stale_edit_never_sends(conference, monkeypatch):
    client, headers, fake, _ = conference
    enable_openai(monkeypatch)
    cloud_calls = []
    monkeypatch.setattr(api_module, "cloud_complete", lambda *args: cloud_calls.append(args) or ProviderResult("no", "test", {}))
    memory = client.post("/api/memories", headers=headers, json={"title": "پیش از رضایت", "content": "متن اولیه", "kind": "note"}).json()
    original_revision = memory["revision"]
    updated = client.patch(f"/api/memories/{memory['id']}", headers=headers, json={"content": "متن تغییرکرده"}).json()
    assert updated["revision"] != original_revision
    payload = {"question": "یک پرسش", "providers": ["openai"], "memory_ids": [memory["id"]],
               "memory_revisions": {memory["id"]: original_revision}, "external_consent": True}
    stale = client.post("/api/conference/sessions", headers=headers, json=payload)
    assert stale.status_code == 409 and "تغییر" in stale.json()["detail"]
    assert cloud_calls == [] and fake.calls == [] and client.get("/api/conference/sessions").json() == []
    for revisions in ({}, {memory["id"]: "not-a-hash"}, {memory["id"]: updated["revision"], "extra": updated["revision"]}):
        assert client.post("/api/conference/sessions", headers=headers, json={**payload, "memory_revisions": revisions}).status_code == 422
    fresh = client.post("/api/conference/sessions", headers=headers, json={**payload, "memory_revisions": {memory["id"]: updated["revision"]}})
    assert fresh.status_code == 202
    result = wait(client, fresh.json()["id"])
    assert result["selected_memories"][0]["content"] == "متن تغییرکرده"
    assert len(cloud_calls) == 1


def enable_arena(monkeypatch):
    # Deliberately invalid/synthetic: tests replace the HTTPS transport and
    # must never call a real provider or incur a charge.
    monkeypatch.setenv("SAYVIS_CONFERENCE_CLOUD", "1")
    monkeypatch.setenv("ARENA_API_KEY", "synthetic-arena-test-key")
    monkeypatch.setenv("SAYVIS_CONFERENCE_ARENA_MODEL", "arena-auto")


def manual_conference(client, headers, question="برای ساخت برنامه چه کنیم؟", contents=None):
    created = client.post("/api/conference/sessions", headers=headers, json={
        "question": question, "category": "code", "providers": []})
    assert created.status_code == 202
    session = created.json()
    for index, content in enumerate(contents or ["پاسخ اول برای بررسی", "پاسخ دوم برای بررسی"]):
        added = client.post(f"/api/conference/sessions/{session['id']}/imports", headers=headers, json={
            "source_label": f"منبع دستی {index}", "model_label": f"مدل ادعایی {index}", "content": content})
        assert added.status_code == 201
        session = added.json()
    return session


def arena_request(session, answers=None, *, consent=True):
    fields = ("id", "source_label", "source_kind", "model_label", "content")
    return {"question": session["question"], "model": "arena-auto", "answers": [
        {key: answer[key] for key in fields} for answer in (answers if answers is not None else session["answers"])
    ], "external_consent": consent}


def test_arena_review_is_consent_scoped_and_only_sends_selected_text(conference, monkeypatch):
    client, headers, _, settings = conference
    sent = []
    monkeypatch.setattr(providers.http.client, "HTTPSConnection", lambda *a, **kw: pytest.fail("real network forbidden"))
    def fake_http(host, path, outbound_headers, payload):
        sent.append((host, path, outbound_headers, payload))
        return {"choices": [{"message": {"content": "برنامهٔ پیشنهادی آزمایشی"}, "finish_reason": "length"}],
                "usage": {"prompt_tokens": 123, "completion_tokens": 45, "total_tokens": 168}}
    monkeypatch.setattr(providers, "_https_json", fake_http)
    session = manual_conference(client, headers, contents=["پاسخ انتخابی اول", "پاسخ انتخابی دوم", "پاسخ خصوصی انتخاب‌نشده"])
    rid = session["id"]
    hidden_memory = client.post("/api/memories", headers=headers, json={
        "title": "خصوصی", "content": "نباید به Arena فرستاده شود", "kind": "note"}).json()
    chosen = [session["answers"][1], session["answers"][0]]
    body = arena_request(session, chosen)
    path = f"/api/conference/sessions/{rid}/arena-summary"
    assert client.post(path, headers=headers, json=body).status_code == 409  # disabled by default
    enable_arena(monkeypatch)
    arena = next(p for p in client.get("/api/conference/providers").json()["providers"] if p["id"] == "arena")
    assert arena["configured"] and arena["model"] == "arena-auto" and not sent
    demo = Settings(database_path=settings.database_path, demo_header_session=True)
    assert not next(p for p in providers.catalogue(demo, FakeModel()) if p["id"] == "arena")["configured"]
    assert client.post(path, json=body).status_code == 403  # no CSRF token
    assert client.post(path, headers=headers, json={**body, "external_consent": False}).status_code == 403
    assert client.post(path, headers=headers, json={**body, "external_consent": "true"}).status_code == 422
    assert client.post(path, headers=headers, json={**body, "model": "unreviewed-model"}).status_code == 409
    assert client.post(path, headers=headers, json={**body, "question": "متن قدیمی و متفاوت"}).status_code == 409
    for field, replacement in (("content", "متن قدیمی"), ("source_label", "نام دیگر"),
                               ("model_label", "مدل دیگر"), ("source_kind", "local"), ("id", "missing")):
        stale = {**body, "answers": [{**body["answers"][0], field: replacement}, body["answers"][1]]}
        assert client.post(path, headers=headers, json=stale).status_code == 409
    duplicate = {**body, "answers": [body["answers"][0], body["answers"][0]]}
    assert client.post(path, headers=headers, json=duplicate).status_code == 422
    assert client.post(path, headers=headers, json={**body, "extra": "invalid"}).status_code == 422
    assert not sent and client.get(f"/api/conference/sessions/{rid}").json()["status"] == "completed"

    assert client.post(path, headers=headers, json=body).status_code == 202
    result = wait(client, rid)
    assert len(sent) == 1
    host, endpoint, outgoing_headers, outgoing = sent[0]
    assert (host, endpoint) == ("api.arena.ai", "/v1/chat/completions")
    assert outgoing_headers["Authorization"] == "Bearer synthetic-arena-test-key"
    assert outgoing["model"] == "arena-auto" and outgoing["max_tokens"] == providers.MAX_OUTPUT_TOKENS
    assert "tools" not in outgoing and len(outgoing["messages"]) == 2
    assert "not the hosted Agent Mode" in outgoing["messages"][0]["content"]
    prompt = outgoing["messages"][1]["content"]
    data = json.loads(prompt.split("\n", 1)[1])
    assert data == {"question": session["question"], "answers": [
        {key: answer[key] for key in ("source_label", "source_kind", "model_label", "content")} for answer in chosen]}
    assert session["answers"][2]["content"] not in prompt and hidden_memory["content"] not in prompt
    assert rid not in prompt and all(answer["id"] not in prompt for answer in session["answers"])
    assert result["summary_status"] == "current" and result["summary_provider"] == "arena"
    assert result["summary"] == "برنامهٔ پیشنهادی آزمایشی" and result["summary_model"] == "arena-auto"
    assert result["summary_sources"] == [answer["id"] for answer in chosen]
    assert result["summary_usage"] == {"input_tokens": 123, "output_tokens": 45, "total_tokens": 168}
    assert result["summary_warning"] and not result["pending_summary_provider"]
    remembered = client.post(f"/api/conference/sessions/{rid}/memories", headers=headers, json={
        "source_id": "summary", "title": "نکتهٔ بررسی‌شده", "content": "یادداشت اصلاح‌شده"})
    assert remembered.status_code == 201
    source = json.loads(remembered.json()["source"][len("conference:"):])
    assert source["kind"] == "summary" and source["provider"] == "arena" and source["label"] == "جمع‌بندی Arena API"
    assert [item["id"] for item in source["references"]] == [item["id"] for item in chosen]
    assert all(item["source_kind"] == "manual" for item in source["references"])
    audit = json.dumps(client.get("/api/activity").json(), ensure_ascii=False)
    assert "پاسخ انتخابی اول" not in audit and "synthetic-arena-test-key" not in audit

    # Replacing an Arena summary locally must update its attribution and clear
    # cloud usage/warning rather than mislabeling the new text.
    assert client.post(f"/api/conference/sessions/{rid}/summary", headers=headers,
                       json={"answer_ids": [chosen[0]["id"]]}).status_code == 202
    local = wait(client, rid)
    assert local["summary_provider"] == "local" and local["summary_usage"] == {} and not local["summary_warning"]
    assert local["summary"] == "خروجی آزمایشی محلی؛ نیازمند بررسی" and len(sent) == 1
    client.cookies.clear()
    assert client.post(path, headers=headers, json=body).status_code == 401


def test_arena_summary_rejects_oversized_utf8_before_any_send(conference, monkeypatch):
    client, headers, _, _ = conference
    enable_arena(monkeypatch)
    monkeypatch.setattr(providers, "_https_json", lambda *a, **kw: pytest.fail("oversized text sent"))
    session = manual_conference(client, headers, contents=["پ" * 6000, "ژ" * 6000])
    response = client.post(f"/api/conference/sessions/{session['id']}/arena-summary", headers=headers,
                           json=arena_request(session))
    assert response.status_code == 409 and "طولانی" in response.json()["detail"]
    unchanged = client.get(f"/api/conference/sessions/{session['id']}").json()
    assert unchanged["status"] == "completed" and unchanged["pending_summary_sources"] == []


def test_arena_cancellation_after_send_retains_old_attribution_and_never_retries(conference, monkeypatch):
    client, headers, _, _ = conference
    enable_arena(monkeypatch)
    session = manual_conference(client, headers)
    rid = session["id"]
    assert client.post(f"/api/conference/sessions/{rid}/summary", headers=headers,
                       json={"answer_ids": [session["answers"][0]["id"]]}).status_code == 202
    old = wait(client, rid)
    assert old["summary_provider"] == "local" and old["summary_status"] == "current"
    entered, release, calls = threading.Event(), threading.Event(), []
    def slow_http(*args):
        calls.append(args)
        entered.set()
        assert release.wait(5)
        return {"choices": [{"message": {"content": "در حال پردازش"}, "finish_reason": "stop"}]}
    monkeypatch.setattr(providers, "_https_json", slow_http)
    try:
        assert client.post(f"/api/conference/sessions/{rid}/arena-summary", headers=headers,
                           json=arena_request(old)).status_code == 202
        assert entered.wait(5)
        assert client.post(f"/api/conference/sessions/{rid}/cancel", headers=headers, json={}).status_code == 200
    finally:
        release.set()
    result = wait(client, rid)
    assert len(calls) == 1 and result["status"] == "cancelled"
    assert "هزینه" in result["error"] and result["summary_status"] == "stale"
    assert result["summary"] == old["summary"] and result["summary_provider"] == "local"
    assert result["pending_summary_sources"] == [] and result["pending_summary_provider"] == ""


def test_arena_failure_and_interrupted_run_are_not_replayed(conference, monkeypatch, caplog):
    client, headers, _, settings = conference
    enable_arena(monkeypatch)
    session = manual_conference(client, headers)
    rid = session["id"]
    calls = []
    def failed_http(*args):
        calls.append(1)
        raise RuntimeError("synthetic-arena-test-key and private prompt must not be logged")
    monkeypatch.setattr(providers, "_https_json", failed_http)
    assert client.post(f"/api/conference/sessions/{rid}/arena-summary", headers=headers,
                       json=arena_request(session)).status_code == 202
    result = wait(client, rid)
    assert len(calls) == 1 and result["status"] == "partial" and result["summary_status"] == "failed"
    assert "synthetic-arena-test-key" not in result["error"] and "synthetic-arena-test-key" not in caplog.text
    # Model a process dying after a billable request was queued. Restarting a
    # new server must mark it interrupted, never resubmit it automatically.
    store = client.app.state.conference_store
    store.prepare_summary(rid, [session["answers"][0]["id"]], provider="arena")
    with sqlite3.connect(settings.database_path) as db:
        db.execute("UPDATE conference_sessions SET owner_pid=2147483646 WHERE id=?", (rid,))
    monkeypatch.setattr("sayvis.conference_store._pid_alive", lambda pid: False)
    restarted = create_app(settings)
    recovered = restarted.state.conference_store.get(rid)
    assert recovered["status"] == "interrupted" and recovered["pending_summary_provider"] == ""
    assert recovered["pending_summary_sources"] == [] and len(calls) == 1
    assert "تکرار نشد" in recovered["error"]


def test_arena_participant_is_also_opt_in_and_receives_no_other_answers(conference, monkeypatch):
    client, headers, _, _ = conference
    enable_arena(monkeypatch)
    sent = []
    def fake_http(host, path, outbound_headers, payload):
        sent.append((host, path, payload))
        return {"choices": [{"message": {"content": "پاسخ مستقل Arena"}, "finish_reason": "stop"}]}
    monkeypatch.setattr(providers, "_https_json", fake_http)
    assert start(client, headers, category="code", selected=["arena"], consent=False).status_code == 403
    created = start(client, headers, category="code", selected=["arena"], consent=True)
    assert created.status_code == 202
    result = wait(client, created.json()["id"])
    assert len(sent) == 1 and sent[0][0:2] == ("api.arena.ai", "/v1/chat/completions")
    assert result["answers"][0]["source_id"] == "arena" and result["answers"][0]["source_kind"] == "cloud"
    assert result["answers"][0]["content"] == "پاسخ مستقل Arena"
    assert "ادعای اجرا نکن" in sent[0][2]["messages"][0]["content"]


@pytest.mark.parametrize("response,expected,warning", [
    ({"choices": [{"message": {"content": "text"}, "finish_reason": "length"}]}, "text", True),
    ({"choices": [{"message": {"refusal": "not permitted"}, "finish_reason": "stop"}]}, "not permitted", False),
    ({"choices": [{"message": {"content": "x" * 7000}, "finish_reason": "stop"}]}, "x" * 6000, True),
])
def test_arena_parser_handles_bounded_text_refusal_and_truncation(tmp_path, monkeypatch, response, expected, warning):
    enable_arena(monkeypatch)
    monkeypatch.setattr(providers, "_https_json", lambda *a, **kw: response)
    result = providers.cloud_complete("arena", Settings(database_path=tmp_path / "unused"), "system", "prompt", expected_model="arena-auto")
    assert result.text == expected and bool(result.warning) is warning


@pytest.mark.parametrize("response", [{}, {"choices": []}, {"choices": [{"message": {"content": None}}]}, {"choices": "bad"}])
def test_arena_parser_rejects_missing_text(tmp_path, monkeypatch, response):
    enable_arena(monkeypatch)
    monkeypatch.setattr(providers, "_https_json", lambda *a, **kw: response)
    with pytest.raises(ProviderError, match="متنی"):
        providers.cloud_complete("arena", Settings(database_path=tmp_path / "unused"), "system", "prompt")


def test_v3_migrates_preserves_conference_and_v3_backup_restores(conference, tmp_path):
    client, headers, _, settings = conference
    original = manual_conference(client, headers, contents=["پاسخ حفظ‌شده در نسخهٔ قبلی"])
    rid = original["id"]
    answer_id = original["answers"][0]["id"]
    assert client.post(f"/api/conference/sessions/{rid}/summary", headers=headers,
                       json={"answer_ids": [answer_id]}).status_code == 202
    before = wait(client, rid)
    # Make an isolated copy and reshape only that copy as an actual v3 DB.
    old_path = tmp_path / "old-v3.sqlite3"
    with sqlite3.connect(settings.database_path) as src, sqlite3.connect(old_path) as dest:
        src.backup(dest)
    with sqlite3.connect(old_path) as db:
        for column in ("summary_provider", "pending_summary_provider", "summary_warning", "summary_usage"):
            db.execute(f"ALTER TABLE conference_sessions DROP COLUMN {column}")
        db.execute("PRAGMA user_version=3")
    old_backup = create_backup(old_path, tmp_path / "v3-backup.sqlite3")
    old_settings = Settings(database_path=old_path, setup_token=TOKEN, secure_cookie=False)
    with TestClient(create_app(old_settings)) as migrated:
        assert migrated.post("/api/auth/login", json={"username": "owner", "password": PASSWORD}).status_code == 200
        restored = migrated.get(f"/api/conference/sessions/{rid}").json()
        assert restored["question"] == before["question"] and restored["answers"][0]["content"] == before["answers"][0]["content"]
        assert restored["summary"] == before["summary"] and restored["summary_sources"] == [answer_id]
        assert restored["summary_provider"] == "local" and restored["summary_usage"] == {}
        assert restored["pending_summary_provider"] == "" and restored["summary_warning"] == ""
    with sqlite3.connect(old_path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 5
    new_backup = create_backup(old_path, tmp_path / "v5-backup.sqlite3")
    # Reject a database that claims v5 while omitting a required field.
    broken = tmp_path / "incomplete-v5.sqlite3"
    with sqlite3.connect(new_backup) as src, sqlite3.connect(broken) as dest:
        src.backup(dest)
    with sqlite3.connect(broken) as db:
        db.execute("ALTER TABLE conference_sessions DROP COLUMN summary_usage")
    with pytest.raises(ValueError, match="complete"):
        create_backup(broken, tmp_path / "must-not-exist.sqlite3")
    restore_backup(old_path, old_backup, server_stopped=True)
    with TestClient(create_app(old_settings)) as restored_app:
        assert restored_app.post("/api/auth/login", json={"username": "owner", "password": PASSWORD}).status_code == 200
        restored_again = restored_app.get(f"/api/conference/sessions/{rid}").json()
        assert restored_again["summary"] == before["summary"] and restored_again["summary_provider"] == "local"
        assert restored_again["answers"][0]["id"] == answer_id


def test_arena_changed_model_is_rejected_before_network(tmp_path, monkeypatch):
    enable_arena(monkeypatch)
    monkeypatch.setattr(providers, "_https_json", lambda *a, **kw: pytest.fail("changed model sent without review"))
    with pytest.raises(ProviderError, match="تغییر کرده"):
        providers.cloud_complete("arena", Settings(database_path=tmp_path / "unused"), "system", "prompt", expected_model="different-model")


def test_arena_worker_rechecks_approved_model_before_send(conference, monkeypatch):
    client, headers, _, _ = conference
    enable_arena(monkeypatch)
    monkeypatch.setattr(providers, "_https_json", lambda *a, **kw: pytest.fail("changed model contacted network"))
    session = manual_conference(client, headers)
    runner = client.app.state.conference_runner
    def change_then_run(session_id, arena_prompt):
        monkeypatch.setenv("SAYVIS_CONFERENCE_ARENA_MODEL", "changed-model")
        runner._summarize(session_id, arena_prompt)
    monkeypatch.setattr(runner, "start_summary", change_then_run)
    response = client.post(f"/api/conference/sessions/{session['id']}/arena-summary", headers=headers,
                           json=arena_request(session))
    assert response.status_code == 202
    result = wait(client, session["id"])
    assert result["status"] == "partial" and "تغییر کرده" in result["error"]


def test_arena_pre_cancelled_worker_does_not_send(conference, monkeypatch):
    client, headers, _, _ = conference
    enable_arena(monkeypatch)
    monkeypatch.setattr(providers, "_https_json", lambda *a, **kw: pytest.fail("cancelled request contacted network"))
    session = manual_conference(client, headers)
    runner, store = client.app.state.conference_runner, client.app.state.conference_store
    def cancel_then_run(session_id, arena_prompt):
        store.cancel(session_id)
        runner._summarize(session_id, arena_prompt)
    monkeypatch.setattr(runner, "start_summary", cancel_then_run)
    response = client.post(f"/api/conference/sessions/{session['id']}/arena-summary", headers=headers,
                           json=arena_request(session))
    assert response.status_code == 202
    result = wait(client, session["id"])
    assert result["status"] == "cancelled" and result["pending_summary_provider"] == ""
