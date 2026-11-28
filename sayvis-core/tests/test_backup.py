import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.backup import create_backup, restore_backup  # noqa: E402
from sayvis.config import Settings  # noqa: E402


def test_online_backup_and_offline_restore_revokes_old_sessions(tmp_path):
    token = "a-temporary-setup-token-that-is-long-enough"
    password = "this-is-a-good-test-password"
    db_path = tmp_path / "data" / "sayvis.sqlite3"
    settings = Settings(database_path=db_path, setup_token=token, secure_cookie=False)
    backup = tmp_path / "private-backup.sqlite3"
    with TestClient(create_app(settings)) as client:
        response = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": password, "setup_token": token})
        csrf = response.json()["csrf"]
        headers = {"X-CSRF-Token": csrf}
        client.post("/api/missions", headers=headers, json={"title": "قبل از پشتیبان"})
        create_backup(db_path, backup)
        client.post("/api/missions", headers=headers, json={"title": "بعد از پشتیبان"})
        old_session = client.cookies.get("sayvis_session")
        assert len(client.get("/api/missions").json()) == 2
    assert backup.stat().st_mode & 0o077 == 0
    with pytest.raises(ValueError, match="Stop every"):
        restore_backup(db_path, backup)
    previous = restore_backup(db_path, backup, server_stopped=True)
    assert previous.exists() and previous.stat().st_mode & 0o077 == 0
    with sqlite3.connect(previous) as db:
        assert db.execute("SELECT COUNT(*) FROM missions").fetchone()[0] == 2
    with TestClient(create_app(settings)) as restored:
        restored.cookies.set("sayvis_session", old_session)
        assert restored.get("/api/missions").status_code == 401
        assert restored.post("/api/auth/login", json={"username": "owner", "password": password}).status_code == 200
        assert [item["title"] for item in restored.get("/api/missions").json()] == ["قبل از پشتیبان"]
        assert any(e["action"] == "restored" for e in restored.get("/api/activity").json())


def test_backup_does_not_overwrite_or_restore_invalid_files(tmp_path):
    settings = Settings(database_path=tmp_path / "sayvis.sqlite3", secure_cookie=False)
    create_app(settings)
    backup = tmp_path / "backup.sqlite3"
    create_backup(settings.database_path, backup)
    before = backup.read_bytes()
    with pytest.raises(FileExistsError):
        create_backup(settings.database_path, backup)
    assert backup.read_bytes() == before
    with pytest.raises(ValueError, match="differ"):
        create_backup(settings.database_path, settings.database_path)
    invalid = tmp_path / "invalid.sqlite3"
    invalid.write_text("not a database")
    with pytest.raises(sqlite3.DatabaseError):
        restore_backup(settings.database_path, invalid, server_stopped=True)
    with sqlite3.connect(settings.database_path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 1
