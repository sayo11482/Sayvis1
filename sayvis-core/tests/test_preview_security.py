import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.config import Settings  # noqa: E402


def test_https_proxy_cookie_and_same_origin_requests(tmp_path):
    origin = "https://8000-sandbox.e2b.app"
    token = "a-test-setup-token-long-enough-for-first-run"
    app = create_app(Settings(database_path=tmp_path / "core.db", setup_token=token, secure_cookie=True, allow_embed=True))
    with TestClient(app, base_url=origin) as client:
        status = client.get("/api/auth/status")
        assert status.json()["setup_enabled"]
        # Only preview mode omits anti-iframe headers; the default is deny.
        assert "x-frame-options" not in status.headers
        response = client.post("/api/auth/setup", headers={"Origin": origin}, json={
            "username": "owner", "display_name": "مالک", "password": "a-secure-test-password", "setup_token": token,
        })
        assert response.status_code == 201
        cookie = response.headers["set-cookie"].lower()
        assert "secure" in cookie and "httponly" in cookie and "samesite=strict" in cookie
        assert client.get("/api/auth/status").json()["user"]["username"] == "owner"
        csrf = response.json()["csrf"]
        result = client.post("/api/missions", headers={"Origin": origin, "X-CSRF-Token": csrf}, json={"title": "هدف"})
        assert result.status_code == 201
        bad = client.post("/api/missions", headers={"Origin": "https://attacker.e2b.app", "X-CSRF-Token": csrf}, json={"title": "هدف"})
        assert bad.status_code == 403


def test_embedding_is_disabled_by_default(tmp_path):
    app = create_app(Settings(database_path=tmp_path / "core.db"))
    with TestClient(app) as client:
        response = client.get("/api/health")
        assert response.headers["x-frame-options"] == "DENY"
        assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
