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


def test_opt_in_header_demo_keeps_csrf_and_revocation_without_cookies(tmp_path):
    origin = "https://8012-sandbox.e2b.app"
    token = "another-test-setup-token-long-enough"
    app = create_app(Settings(database_path=tmp_path / "demo.db", setup_token=token,
                              secure_cookie=True, allow_embed=True, demo_header_session=True))
    with TestClient(app, base_url=origin) as client:
        assert client.get('/api/auth/status').json()['demo_mode'] is True
        setup = client.post('/api/auth/setup', headers={'Origin': origin}, json={
            'username': 'owner', 'display_name': 'مالک', 'password': 'a-strong-demo-password', 'setup_token': token,
        })
        assert setup.status_code == 201 and 'set-cookie' not in setup.headers
        session = setup.json()['preview_session']
        csrf = setup.json()['csrf']
        assert client.get('/api/missions').status_code == 401
        header = {'X-Sayvis-Preview-Session': session}
        assert client.get('/api/missions', headers=header).status_code == 200
        assert client.get('/api/auth/status', headers=header).json()['user']['username'] == 'owner'
        assert client.post('/api/missions', headers=header, json={'title': 'هدف'}).status_code == 403
        assert client.post('/api/missions', headers={**header, 'X-CSRF-Token': csrf, 'Origin': 'https://bad.example'}, json={'title': 'هدف'}).status_code == 403
        assert client.post('/api/missions', headers={**header, 'X-CSRF-Token': csrf, 'Origin': origin}, json={'title': 'هدف'}).status_code == 201
        assert client.post('/api/auth/logout', headers={**header, 'X-CSRF-Token': csrf}, json={}).status_code == 200
        assert client.get('/api/missions', headers=header).status_code == 401


def test_normal_mode_ignores_demo_header_and_setup_still_requires_long_password(tmp_path):
    app = create_app(Settings(database_path=tmp_path / 'normal.db', setup_token='a-long-normal-setup-token-for-test', secure_cookie=False))
    with TestClient(app) as client:
        short = client.post('/api/auth/setup', json={'username': 'owner', 'display_name': 'مالک', 'password': 'short', 'setup_token': 'a-long-normal-setup-token-for-test'})
        assert short.status_code == 422
        setup = client.post('/api/auth/setup', json={'username': 'owner', 'display_name': 'مالک', 'password': 'a-strong-local-password', 'setup_token': 'a-long-normal-setup-token-for-test'})
        assert setup.status_code == 201 and 'preview_session' not in setup.json()
        cookie = client.cookies.get('sayvis_session')
        client.cookies.clear()
        assert client.get('/api/missions', headers={'X-Sayvis-Preview-Session': cookie}).status_code == 401
