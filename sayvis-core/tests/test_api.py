import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.config import Settings  # noqa: E402
from sayvis.security import session_hash  # noqa: E402

SETUP_TOKEN = "local-test-setup-token-which-is-long-enough"
PASSWORD = "a-long-local-password"


@pytest.fixture
def settings(tmp_path):
    return Settings(database_path=tmp_path / "sayvis.sqlite3", setup_token=SETUP_TOKEN, secure_cookie=False)


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as client:
        yield client


def setup(client):
    response = client.post("/api/auth/setup", json={
        "username": "Owner", "display_name": "مالک سایویس", "password": PASSWORD, "setup_token": SETUP_TOKEN,
    })
    assert response.status_code == 201, response.text
    return response.json()["csrf"]


def headers(csrf):
    return {"X-CSRF-Token": csrf}


def test_initial_setup_requires_server_secret(tmp_path):
    app = create_app(Settings(database_path=tmp_path / "no-key.db", setup_token="too-short", secure_cookie=False))
    with TestClient(app) as client:
        status = client.get("/api/auth/status").json()
        assert status["needs_setup"] is True and status["setup_enabled"] is False
        response = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": PASSWORD, "setup_token": "too-short"})
        assert response.status_code == 503
        assert client.get("/api/missions").status_code == 401


def test_setup_auth_hashes_credentials_and_does_not_store_raw_session(client):
    wrong = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": PASSWORD, "setup_token": "wrong-token"})
    assert wrong.status_code == 403
    csrf = setup(client)
    status = client.get("/api/auth/status").json()
    assert status["user"] == {"username": "owner", "display_name": "مالک سایویس"}
    assert status["csrf"] == csrf
    owner = client.app.state.database.owner()
    assert owner["password_hash"] != PASSWORD
    assert PASSWORD not in str(owner)
    raw_token = client.cookies.get("sayvis_session")
    with client.app.state.database.connect() as db:
        stored = db.execute("SELECT token_hash FROM sessions").fetchone()[0]
    assert stored == session_hash(raw_token) and stored != raw_token
    assert client.get("/api/missions").json() == []
    again = client.post("/api/auth/setup", json={"username": "other", "display_name": "دوم", "password": PASSWORD, "setup_token": SETUP_TOKEN})
    assert again.status_code == 409


def test_concurrent_first_run_has_one_owner(settings):
    app = create_app(settings)
    data = {"username": "owner", "display_name": "مالک", "password": PASSWORD, "setup_token": SETUP_TOKEN}
    def attempt(_):
        with TestClient(app) as c:
            return c.post("/api/auth/setup", json=data).status_code
    with ThreadPoolExecutor(max_workers=2) as executor:
        statuses = list(executor.map(attempt, range(2)))
    assert sorted(statuses) == [201, 409]


def test_login_logout_and_expired_session(client):
    csrf = setup(client)
    assert client.post("/api/auth/logout", headers=headers(csrf), json={}).status_code == 200
    assert client.get("/api/missions").status_code == 401
    wrong = client.post("/api/auth/login", json={"username": "owner", "password": "not-the-correct-password"})
    assert wrong.status_code == 401
    login = client.post("/api/auth/login", json={"username": "OWNER", "password": PASSWORD})
    assert login.status_code == 200
    assert login.json()["csrf"] != csrf
    raw_token = client.cookies.get("sayvis_session")
    with client.app.state.database.connect() as db:
        db.execute("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", (int(time.time()) - 1, session_hash(raw_token)))
    assert client.get("/api/memories").status_code == 401


def test_csrf_and_cross_origin_form_writes_are_rejected(client):
    csrf = setup(client)
    payload = {"title": "مأموریت", "description": "", "priority": "normal"}
    assert client.post("/api/missions", json=payload).status_code == 403
    assert client.post("/api/missions", headers={"X-CSRF-Token": "incorrect"}, json=payload).status_code == 403
    assert client.post("/api/missions", headers={**headers(csrf), "Origin": "https://attacker.example"}, json=payload).status_code == 403
    assert client.post("/api/missions", headers=headers(csrf), content="title=hello").status_code == 415
    assert client.post("/api/missions", headers={**headers(csrf), "Origin": "http://testserver"}, json=payload).status_code == 201


def test_mission_lifecycle_and_validation(client):
    csrf = setup(client)
    created = client.post("/api/missions", headers=headers(csrf), json={"title": "  ساخت هسته  ", "description": "گام نخست", "priority": "high"})
    assert created.status_code == 201
    mission = created.json()
    assert mission["title"] == "ساخت هسته" and mission["status"] == "planned"
    mid = mission["id"]
    changed = client.patch(f"/api/missions/{mid}", headers=headers(csrf), json={"status": "in_progress"})
    assert changed.status_code == 200 and changed.json()["status"] == "in_progress"
    assert client.patch(f"/api/missions/{mid}", headers=headers(csrf), json={"status": "magic"}).status_code == 422
    assert client.patch(f"/api/missions/{mid}", headers=headers(csrf), json={}).status_code == 422
    assert client.patch(f"/api/missions/{mid}", headers=headers(csrf), json={"status": "done", "title": "تحویل هسته"}).json()["title"] == "تحویل هسته"
    assert len(client.get("/api/missions").json()) == 1
    assert client.request("DELETE", f"/api/missions/{mid}", headers=headers(csrf), json={}).status_code == 200
    assert client.request("DELETE", f"/api/missions/{mid}", headers=headers(csrf), json={}).status_code == 404
    assert client.get("/api/missions").json() == []


def test_persistent_user_entered_memory_edit_and_delete(client, settings):
    csrf = setup(client)
    secret_note = "یادداشت من: این متن نباید در سیاهه باشد"
    created = client.post("/api/memories", headers=headers(csrf), json={"title": "انتخاب من", "content": secret_note, "kind": "preference"})
    assert created.status_code == 201
    memory = created.json()
    assert memory["source"] == "owner" and memory["content"] == secret_note
    # A fresh application instance reads the same database; no external service is used.
    with TestClient(create_app(settings)) as second:
        login = second.post("/api/auth/login", json={"username": "owner", "password": PASSWORD})
        assert login.status_code == 200
        assert second.get("/api/memories").json()[0]["content"] == secret_note
        csrf2 = login.json()["csrf"]
        assert second.patch(f"/api/memories/{memory['id']}", headers=headers(csrf2), json={"content": "به‌روز شد"}).json()["content"] == "به‌روز شد"
    assert secret_note not in str(client.get("/api/activity").json())
    assert client.request("DELETE", f"/api/memories/{memory['id']}", headers=headers(csrf), json={}).status_code == 200
    assert client.get("/api/memories").json() == []


def test_event_log_has_only_actual_actions_and_no_passwords(client):
    csrf = setup(client)
    client.post("/api/missions", headers=headers(csrf), json={"title": "عنوان خصوصی", "description": "متن خصوصی", "priority": "low"})
    events = client.get("/api/activity").json()
    assert [e["action"] for e in events][:2] == ["created", "owner_setup"]
    assert "عنوان خصوصی" not in str(events) and "متن خصوصی" not in str(events) and PASSWORD not in str(events)


def test_validation_does_not_echo_password_or_unknown_input(client):
    too_short = "secret"
    response = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": too_short, "setup_token": SETUP_TOKEN})
    assert response.status_code == 422 and too_short not in response.text
    csrf = setup(client)
    response = client.post("/api/missions", headers=headers(csrf), json={"title": "x", "unexpected": "value"})
    assert response.status_code == 422 and "value" not in response.text


def test_password_attempts_are_limited(client):
    csrf = setup(client)
    client.post("/api/auth/logout", headers=headers(csrf), json={})
    for _ in range(8):
        assert client.post("/api/auth/login", json={"username": "owner", "password": "incorrect-password"}).status_code == 401
    assert client.post("/api/auth/login", json={"username": "owner", "password": PASSWORD}).status_code == 429


def test_database_uses_restrictive_permissions_and_sql_parameters(client, settings):
    csrf = setup(client)
    title = "سلام '); DROP TABLE memories; --"
    assert client.post("/api/missions", headers=headers(csrf), json={"title": title}).json()["title"] == title
    assert client.get("/api/memories").status_code == 200
    if sys.platform != "win32":
        assert settings.database_path.stat().st_mode & 0o077 == 0
    with sqlite3.connect(settings.database_path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 1
