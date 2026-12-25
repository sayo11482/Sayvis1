import os
import sqlite3
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.backup import create_backup, restore_backup  # noqa: E402
from sayvis.config import Settings  # noqa: E402
from sayvis.team_store import TeamConflict  # noqa: E402

TOKEN = "setup-token-for-team-test-is-long-enough"
PASSWORD = "a-strong-local-test-password"


class FakeLocalModel:
    """Only a test double; preview uses real llama.cpp when configured."""
    def __init__(self):
        self.calls = []

    def status(self):
        return {"available": True, "loaded": True, "model_label": "test double", "offline": True, "reason": ""}

    def reserve(self):
        class Reservation:
            model_id = "test"
            label = "test double"
            def release(self):
                pass
        return Reservation()

    def complete(self, system, prompt):
        self.calls.append((system, prompt))
        if "نقش:" in prompt:
            return f"پاسخ آزمایشی شماره {len(self.calls)}"
        return "پیشنهاد آزمایشی: راهکار، دلیل و ریسک"


@pytest.fixture
def setup_team(tmp_path):
    settings = Settings(database_path=tmp_path / "team.db", setup_token=TOKEN, secure_cookie=False)
    app = create_app(settings)
    with TestClient(app) as client:
        response = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": PASSWORD, "setup_token": TOKEN})
        assert response.status_code == 201
        yield client, {"X-CSRF-Token": response.json()["csrf"]}, settings


def create_agent(client, headers, name="طراح سه‌بعدی"):
    response = client.post("/api/team/agents", headers=headers, json={
        "name": name, "specialty": "طراحی وب سه‌بعدی", "learning_mission": "یادگیری طراحی سایت سه‌بعدی", "continuous_learning": True,
    })
    assert response.status_code == 201, response.text
    return response.json()


def create_room(client, headers, agents):
    response = client.post("/api/team/rooms", headers=headers, json={
        "title": "پروژه سایت", "brief": "طراحی یک وب‌سایت سبک و تعاملی", "agent_ids": [a["id"] for a in agents],
    })
    assert response.status_code == 201, response.text
    return response.json()


def wait_for_room(client, room_id, statuses=("completed", "failed", "cancelled")):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        room = client.get(f"/api/team/rooms/{room_id}").json()
        if room["run"] and room["run"]["status"] in statuses:
            return room
        time.sleep(.01)
    raise AssertionError("team run did not finish")


def test_team_auth_csrf_and_missing_model(setup_team):
    client, headers, _ = setup_team
    status = client.get("/api/team/status").json()
    assert status["available"] is False and status["offline"] is True
    payload = {"name": "x", "specialty": "y", "learning_mission": "test"}
    assert client.post("/api/team/agents", json=payload).status_code == 403
    agent = create_agent(client, headers)
    room = create_room(client, headers, [agent])
    assert client.post(f"/api/team/rooms/{room['id']}/runs", headers=headers,
                       json={"mode": "discussion", "agent_ids": [agent["id"]]}).status_code == 503
    assert client.get(f"/api/team/rooms/{room['id']}").json()["messages"] == []
    client.cookies.clear()
    assert client.get("/api/team/agents").status_code == 401
    assert client.get("/api/team/rooms").status_code == 401


def test_agent_capacity_validation_notes_and_audit(setup_team):
    client, headers, _ = setup_team
    first = create_agent(client, headers)
    note = "یک نکتهٔ خصوصی دربارهٔ WebGL"
    response = client.post(f"/api/team/agents/{first['id']}/knowledge", headers=headers, json={"content": note})
    assert response.status_code == 201
    note_id = response.json()["id"]
    assert client.get(f"/api/team/agents/{first['id']}/knowledge").json()[0]["content"] == note
    assert client.get("/api/team/agents").json()[0]["knowledge_count"] == 1
    update = client.patch(f"/api/team/agents/{first['id']}", headers=headers, json={"specialty": "برنامه‌نویسی گرافیک", "continuous_learning": False})
    assert update.status_code == 200 and update.json()["continuous_learning"] is False
    assert client.patch(f"/api/team/agents/{first['id']}", headers=headers, json={}).status_code == 422
    for i in range(19):
        create_agent(client, headers, f"ایجنت {i}")
    assert client.post("/api/team/agents", headers=headers, json={"name": "بیش از ظرفیت", "specialty": "طراحی", "learning_mission": "یادگیری طراحی"}).status_code == 409
    assert len(client.get("/api/team/agents").json()) == 20
    assert note not in str(client.get("/api/activity").json())
    assert client.request("DELETE", f"/api/team/agents/{first['id']}/knowledge/{note_id}", headers=headers, json={}).status_code == 200
    assert client.request("DELETE", f"/api/team/agents/{first['id']}", headers=headers, json={}).status_code == 200
    assert len(client.get("/api/team/agents").json()) == 19


def test_capacity_is_atomic_under_concurrency(setup_team):
    client, _, _ = setup_team
    store = client.app.state.team_store
    values = {"name": "عامل", "specialty": "طراحی", "learning_mission": "یادگیری طراحی", "continuous_learning": True}
    def add(_):
        try:
            store.create_agent(values)
            return "created"
        except TeamConflict:
            return "full"
    with ThreadPoolExecutor(max_workers=10) as workers:
        outcomes = list(workers.map(add, range(25)))
    assert outcomes.count("created") == 20 and outcomes.count("full") == 5


def test_real_workflow_contract_with_explicit_test_double(setup_team):
    client, headers, settings = setup_team
    fake = FakeLocalModel()
    client.app.state.team_runner.model = fake
    a, b = create_agent(client, headers, "طراح"), create_agent(client, headers, "منتقد")
    client.post(f"/api/team/agents/{a['id']}/knowledge", headers=headers, json={"content": "عملکرد موبایل مهم است"})
    room = create_room(client, headers, [a, b])
    rid = room["id"]
    assert client.post(f"/api/team/rooms/{rid}/decision", headers=headers, json={"content": "تصمیم"}).status_code == 409
    assert client.post(f"/api/team/rooms/{rid}/messages", headers=headers, json={"content": "پروژه را تحلیل کنید."}).status_code == 201
    started = client.post(f"/api/team/rooms/{rid}/runs", headers=headers, json={"mode": "discussion", "agent_ids": [a["id"], b["id"]]})
    assert started.status_code == 202
    result = wait_for_room(client, rid)
    assert result["run"]["status"] == "completed" and result["run"]["completed"] == 3
    assert [m["author_type"] for m in result["messages"]] == ["owner", "agent", "agent"]
    assert [m["author_name"] for m in result["messages"][-2:]] == ["طراح", "منتقد"]
    assert "عملکرد موبایل مهم است" in fake.calls[0][1]
    assert "پاسخ آزمایشی شماره 1" in fake.calls[1][1]  # sequential debate, not canned UI text
    assert result["proposed_decision"].startswith("پیشنهاد آزمایشی")
    approval = client.post(f"/api/team/rooms/{rid}/decision", headers=headers, json={"content": "نتیجهٔ ویرایش و تأییدشده"})
    assert approval.status_code == 201 and approval.json()["status"] == "planned"
    assert approval.json()["description"] == "نتیجهٔ ویرایش و تأییدشده"
    assert client.post(f"/api/team/rooms/{rid}/decision", headers=headers, json={"content": "تکرار"}).status_code == 409
    assert len(client.get("/api/missions").json()) == 1
    # Deleting an agent preserves its historical model-generated message.
    assert client.request("DELETE", f"/api/team/agents/{a['id']}", headers=headers, json={}).status_code == 200
    preserved = client.get(f"/api/team/rooms/{rid}").json()["messages"][1]
    assert preserved["agent_id"] is None and preserved["author_name"] == "طراح"
    # SQLite restart preserves the room and the approved mission.
    with TestClient(create_app(settings)) as second:
        assert second.post("/api/auth/login", json={"username": "owner", "password": PASSWORD}).status_code == 200
        assert second.get(f"/api/team/rooms/{rid}").json()["approved_decision"] == "نتیجهٔ ویرایش و تأییدشده"


def test_run_can_be_cancelled_after_current_response(setup_team):
    client, headers, _ = setup_team
    entered, release = threading.Event(), threading.Event()
    class BlockingModel(FakeLocalModel):
        def complete(self, system, prompt):
            entered.set()
            assert release.wait(5)
            return "پاسخ اول"
    client.app.state.team_runner.model = BlockingModel()
    a = create_agent(client, headers)
    room = create_room(client, headers, [a])
    rid = room["id"]
    started = client.post(f"/api/team/rooms/{rid}/runs", headers=headers, json={"agent_ids": [a["id"]]})
    assert started.status_code == 202 and entered.wait(3)
    run_id = started.json()["id"]
    assert client.post(f"/api/team/rooms/{rid}/runs", headers=headers, json={"agent_ids": [a["id"]]}).status_code == 409
    assert client.request("DELETE", f"/api/team/agents/{a['id']}", headers=headers, json={}).status_code == 409
    assert client.post(f"/api/team/rooms/{rid}/decision", headers=headers, json={"content": "زود است"}).status_code == 409
    assert client.post(f"/api/team/rooms/{rid}/runs/{run_id}/cancel", headers=headers, json={}).status_code == 200
    release.set()
    finished = wait_for_room(client, rid)
    assert finished["run"]["status"] == "cancelled" and finished["run"]["completed"] == 1
    assert len(finished["messages"]) == 1 and not finished["proposed_decision"]


def test_version_one_migrates_and_backups_include_team_data(setup_team, tmp_path):
    client, headers, settings = setup_team
    client.post("/api/missions", headers=headers, json={"title": "اطلاعات قدیمی"})
    # Recreate a v1-shaped database while retaining the old tables and records.
    with sqlite3.connect(settings.database_path) as db:
        db.execute("PRAGMA foreign_keys=OFF")
        for table in ("conference_answers", "conference_sessions", "team_runs", "team_messages", "team_room_agents", "team_knowledge", "team_rooms", "team_agents"):
            db.execute(f"DROP TABLE {table}")
        db.execute("PRAGMA user_version=1")
    old_backup = tmp_path / "old.sqlite3"
    create_backup(settings.database_path, old_backup)
    migrated = create_app(settings)
    with TestClient(migrated) as second:
        login = second.post("/api/auth/login", json={"username": "owner", "password": PASSWORD})
        h = {"X-CSRF-Token": login.json()["csrf"]}
        assert second.get("/api/missions").json()[0]["title"] == "اطلاعات قدیمی"
        create_agent(second, h)
    snapshot = tmp_path / "new.sqlite3"
    create_backup(settings.database_path, snapshot)
    with sqlite3.connect(snapshot) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 5
        assert db.execute("SELECT COUNT(*) FROM team_agents").fetchone()[0] == 1
    restore_backup(settings.database_path, old_backup, server_stopped=True)
    with TestClient(create_app(settings)) as third:
        assert third.post("/api/auth/login", json={"username": "owner", "password": PASSWORD}).status_code == 200
        assert third.get("/api/missions").json()[0]["title"] == "اطلاعات قدیمی"
        assert third.get("/api/team/agents").json() == []
    with sqlite3.connect(settings.database_path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 5


def test_real_local_model_when_a_gguf_is_supplied(tmp_path):
    model_path = os.environ.get("SAYVIS_TEST_GGUF")
    if not model_path:
        pytest.skip("Set SAYVIS_TEST_GGUF to run an actual offline GGUF smoke test")
    from sayvis.local_ai import LocalModel
    model = LocalModel(Settings(database_path=tmp_path / "x.db", local_model_path=Path(model_path), local_model_context=1024))
    assert model.status()["available"]
    answer = model.complete("You are a concise assistant.", "Name one JavaScript library for 3D web graphics.")
    assert answer.strip() and "<think>" not in answer
    assert model.status()["loaded"] is True
