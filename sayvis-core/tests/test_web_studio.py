import json
import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from sayvis.app import create_app  # noqa: E402
from sayvis.backup import create_backup, restore_backup  # noqa: E402
from sayvis.config import Settings  # noqa: E402
from sayvis.web_studio import PREVIEW_HASH  # noqa: E402

TOKEN = 'synthetic-studio-setup-token-long-enough'
PASSWORD = 'synthetic-studio-password-12345'


@pytest.fixture
def studio(tmp_path):
    settings = Settings(database_path=tmp_path / 'studio.sqlite3', setup_token=TOKEN, secure_cookie=False)
    with TestClient(create_app(settings)) as client:
        setup = client.post('/api/auth/setup', json={'username': 'owner', 'display_name': 'مالک',
                            'password': PASSWORD, 'setup_token': TOKEN})
        assert setup.status_code == 201
        yield client, {'X-CSRF-Token': setup.json()['csrf']}, settings


def test_virtual_project_lifecycle_conflicts_and_no_code_in_audit(studio):
    client, headers, settings = studio
    assert client.post('/api/studio/projects', json={'title': 'x'}).status_code == 403
    assert client.post('/api/studio/projects', headers=headers, json={'title': '  '}).status_code == 422
    assert client.post('/api/studio/projects', headers=headers, json={'title': 'x', 'path': '/etc/passwd'}).status_code == 422
    created = client.post('/api/studio/projects', headers=headers, json={'title': '  پروژهٔ من  '})
    assert created.status_code == 201
    item = created.json()
    assert item['title'] == 'پروژهٔ من' and item['revision'] == 1 and 'hello' in item['javascript']
    ident = item['id']
    listing = client.get('/api/studio/projects').json()
    assert len(listing) == 1 and 'html' not in listing[0] and listing[0]['id'] == ident
    source = {'title': 'ویرایش دوم', 'html': '<h1>متن خصوصی 912</h1>', 'css': 'h1 {color:red}',
              'javascript': "document.querySelector('h1').textContent = 'سلام'", 'expected_revision': 1}
    updated = client.put(f'/api/studio/projects/{ident}', headers=headers, json=source)
    assert updated.status_code == 200 and updated.json()['revision'] == 2
    assert client.put(f'/api/studio/projects/{ident}', headers=headers, json=source).status_code == 409
    assert client.request('DELETE', f'/api/studio/projects/{ident}', headers=headers, json={'expected_revision': 1}).status_code == 409
    assert client.get(f'/api/studio/projects/{ident}').json()['html'] == source['html']
    assert client.put(f'/api/studio/projects/{ident}', headers=headers,
                      json={**source, 'expected_revision': 2, 'html': 'x' * 20001}).status_code == 422
    assert client.put(f'/api/studio/projects/{ident}', headers=headers,
                      json={**source, 'expected_revision': True}).status_code == 422
    huge = client.put(f'/api/studio/projects/{ident}', headers={**headers, 'Content-Type': 'application/json'}, content=b'x' * 300001)
    assert huge.status_code == 413
    audit = json.dumps(client.get('/api/activity').json(), ensure_ascii=False)
    assert 'متن خصوصی 912' not in audit and "querySelector" not in audit
    # A second app instance can read the stored text; no host filesystem paths are involved.
    with TestClient(create_app(settings)) as other:
        assert other.post('/api/auth/login', json={'username': 'owner', 'password': PASSWORD}).status_code == 200
        assert other.get(f'/api/studio/projects/{ident}').json()['javascript'] == source['javascript']
    assert client.request('DELETE', f'/api/studio/projects/{ident}', headers=headers, json={'expected_revision': 2}).status_code == 200
    assert client.get(f'/api/studio/projects/{ident}').status_code == 404
    client.cookies.clear()
    assert client.get('/api/studio/projects').status_code == 401


def test_preview_shell_has_strict_separate_csp_and_no_project_data(studio):
    client, _, _ = studio
    for mode in ('static', 'interactive'):
        response = client.get(f'/studio-preview/{mode}')
        assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
        csp = response.headers['content-security-policy']
        assert "sandbox allow-scripts" in csp and "connect-src 'none'" in csp
        assert "form-action 'none'" in csp and "object-src 'none'" in csp
        assert response.headers['x-frame-options'] == 'SAMEORIGIN'
        assert 'متن خصوصی' not in response.text and 'preview-root' in response.text
        if mode == 'static':
            assert f"script-src 'sha256-{PREVIEW_HASH}'" in csp and "script-src 'unsafe-inline'" not in csp
        else:
            assert "script-src 'unsafe-inline'" in csp
    main_csp = client.get('/api/health').headers['content-security-policy']
    assert "script-src 'self'" in main_csp and "'unsafe-inline'" not in main_csp
    assert client.get('/studio-preview/anything').status_code == 422


def test_project_survives_backup_and_v4_restore_migration(studio, tmp_path):
    client, headers, settings = studio
    ident = client.post('/api/studio/projects', headers=headers, json={'title': 'نسخهٔ پشتیبان'}).json()['id']
    backup = create_backup(settings.database_path, tmp_path / 'v5.sqlite3')
    with sqlite3.connect(backup) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0] == 5
        assert db.execute('SELECT count(*) FROM web_projects').fetchone()[0] == 1
    assert client.request('DELETE', f'/api/studio/projects/{ident}', headers=headers, json={'expected_revision': 1}).status_code == 200
    # Restore into a separate stopped installation, never the active client.
    restored_settings = Settings(database_path=tmp_path / 'restore-target.sqlite3', setup_token=TOKEN, secure_cookie=False)
    create_app(restored_settings)
    restore_backup(restored_settings.database_path, backup, server_stopped=True)
    with TestClient(create_app(restored_settings)) as restored:
        assert restored.post('/api/auth/login', json={'username': 'owner', 'password': PASSWORD}).status_code == 200
        assert restored.get(f'/api/studio/projects/{ident}').json()['title'] == 'نسخهٔ پشتیبان'
    # Simulate an actual v4 backup, with no studio table. Upgrade makes an
    # empty table without changing the preexisting owner or other data.
    old = tmp_path / 'v4.sqlite3'
    with sqlite3.connect(backup) as src, sqlite3.connect(old) as dest:
        src.backup(dest)
    with sqlite3.connect(old) as db:
        db.execute('DROP TABLE web_projects')
        db.execute('PRAGMA user_version=4')
    create_backup(old, tmp_path / 'v4-validated.sqlite3')
    old_settings = Settings(database_path=old, setup_token=TOKEN, secure_cookie=False)
    with TestClient(create_app(old_settings)) as migrated:
        assert migrated.post('/api/auth/login', json={'username': 'owner', 'password': PASSWORD}).status_code == 200
        assert migrated.get('/api/studio/projects').json() == []
    with sqlite3.connect(old) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0] == 5


def _make_v3_database(path):
    """Shape a disposable database like v3, with a sentinel existing row."""
    create_app(Settings(database_path=path, secure_cookie=False))
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO missions VALUES ('sentinel','preserve me','','planned','normal','now','now')")
        db.execute('DROP TABLE web_projects')
        for column in ('summary_provider', 'pending_summary_provider', 'summary_warning', 'summary_usage'):
            db.execute(f'ALTER TABLE conference_sessions DROP COLUMN {column}')
        db.execute('PRAGMA user_version=3')


def test_concurrent_v3_migrations_are_serialized_and_preserve_data(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from sayvis.database import Database

    path = tmp_path / 'concurrent.sqlite3'
    _make_v3_database(path)
    barrier = Barrier(6)

    def initialize(_):
        barrier.wait(timeout=5)
        Database(path)

    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(initialize, range(6)))
    with sqlite3.connect(path) as db:
        assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
        assert db.execute('PRAGMA user_version').fetchone()[0] == 5
        assert db.execute('SELECT title FROM missions WHERE id=?', ('sentinel',)).fetchone()[0] == 'preserve me'
        assert db.execute('SELECT count(*) FROM web_projects').fetchone()[0] == 0
        assert {'summary_provider', 'summary_usage'} <= {r[1] for r in db.execute('PRAGMA table_info(conference_sessions)')}


def test_v3_migration_is_atomic_on_incompatible_studio_table(tmp_path):
    from sayvis.database import Database

    path = tmp_path / 'invalid.sqlite3'
    _make_v3_database(path)
    with sqlite3.connect(path) as db:
        db.execute('CREATE TABLE web_projects (unrelated TEXT)')
    with pytest.raises(RuntimeError, match='migration rolled back'):
        Database(path)
    with sqlite3.connect(path) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0] == 3
        assert 'summary_provider' not in {r[1] for r in db.execute('PRAGMA table_info(conference_sessions)')}
        assert db.execute('SELECT title FROM missions WHERE id=?', ('sentinel',)).fetchone()[0] == 'preserve me'
        assert {r[1] for r in db.execute('PRAGMA table_info(web_projects)')} == {'unrelated'}


def test_future_schema_is_not_modified(tmp_path):
    from sayvis.database import Database

    path = tmp_path / 'future.sqlite3'
    with sqlite3.connect(path) as db:
        db.execute('CREATE TABLE sentinel (value TEXT)')
        db.execute("INSERT INTO sentinel VALUES ('untouched')")
        db.execute('PRAGMA user_version=6')
    with pytest.raises(RuntimeError, match='newer'):
        Database(path)
    with sqlite3.connect(path) as db:
        assert db.execute('PRAGMA user_version').fetchone()[0] == 6
        assert db.execute('SELECT value FROM sentinel').fetchone()[0] == 'untouched'
        assert {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")} == {'sentinel'}


def test_v5_backup_rejects_missing_studio_columns(studio, tmp_path):
    _, _, settings = studio
    broken = tmp_path / 'broken-v5.sqlite3'
    with sqlite3.connect(settings.database_path) as src, sqlite3.connect(broken) as dest:
        src.backup(dest)
    with sqlite3.connect(broken) as db:
        db.execute('ALTER TABLE web_projects DROP COLUMN javascript')
    target = tmp_path / 'not-created.sqlite3'
    with pytest.raises(ValueError, match='complete'):
        create_backup(broken, target)
    assert not target.exists()


def test_local_suggestion_is_bounded_review_only_and_model_bound(studio, monkeypatch):
    from sayvis.local_ai import LocalModelBusy, LocalModelError, LocalModelUnavailable

    client, headers, settings = studio
    model = client.app.state.local_model
    releases = []
    calls = []

    class Reservation:
        model_id = 'local-coder'
        label = 'مدل آزمایشی محلی'
        def release(self):
            releases.append(True)

    def fake_complete(system, prompt):
        calls.append((system, json.loads(prompt)))
        return '<h1>پیشنهاد بازبینی‌شده</h1>'

    monkeypatch.setattr(model, 'reserve_if_idle', lambda: Reservation())
    monkeypatch.setattr(model, 'complete', fake_complete)
    payload = {'file': 'html', 'source': '<p>فقط این فایل</p>', 'instruction': 'عنوان اضافه کن', 'model_id': 'local-coder'}
    assert client.post('/api/studio/suggest', json=payload).status_code == 403
    assert client.post('/api/studio/suggest', headers=headers, json={**payload, 'source': 'x' * 1801}).status_code == 422
    assert client.post('/api/studio/suggest', headers=headers, json={**payload, 'instruction': '  '}).status_code == 422
    assert client.post('/api/studio/suggest', headers=headers, json={**payload, 'file': '../../etc/passwd'}).status_code == 422
    assert client.post('/api/studio/suggest', headers=headers, json={**payload, 'model_id': 'different'}).status_code == 409
    assert calls == [] and len(releases) == 1
    result = client.post('/api/studio/suggest', headers=headers, json=payload)
    assert result.status_code == 200 and result.json()['model_id'] == 'local-coder'
    assert result.json()['suggestion'] == '<h1>پیشنهاد بازبینی‌شده</h1>'
    assert calls[0][1] == {'file_type': 'html', 'current_file': payload['source'], 'requested_change': payload['instruction']}
    assert len(releases) == 2
    with sqlite3.connect(settings.database_path) as db:
        assert db.execute('SELECT count(*) FROM web_projects').fetchone()[0] == 0
        assert payload['source'] not in str(db.execute('SELECT * FROM audit_events').fetchall())

    def busy():
        raise LocalModelBusy()
    monkeypatch.setattr(model, 'reserve_if_idle', busy)
    assert client.post('/api/studio/suggest', headers=headers, json=payload).status_code == 409

    def unavailable():
        raise LocalModelUnavailable()
    monkeypatch.setattr(model, 'reserve_if_idle', unavailable)
    assert client.post('/api/studio/suggest', headers=headers, json=payload).status_code == 503

    def failed(*_args):
        raise LocalModelError()
    monkeypatch.setattr(model, 'reserve_if_idle', lambda: Reservation())
    monkeypatch.setattr(model, 'complete', failed)
    assert client.post('/api/studio/suggest', headers=headers, json=payload).status_code == 503
    assert len(releases) == 3


@pytest.mark.parametrize('text,file_type,expected', [
    ('```html\n<h1>Welcome</h1>\n```', 'html', ('<h1>Welcome</h1>', True)),
    ('```js\nconsole.log(1)\n```', 'javascript', ('console.log(1)', True)),
    ('```\nbody { color: red }\n```', 'css', ('body { color: red }', True)),
    ('Explanation:\n```html\n<h1>Hi</h1>\n```', 'html', ('Explanation:\n```html\n<h1>Hi</h1>\n```', False)),
    ('```css\nbody{}\n```', 'html', ('```css\nbody{}\n```', False)),
    ('```html\n<h1>unfinished</h1>', 'html', ('```html\n<h1>unfinished</h1>', False)),
])
def test_only_complete_matching_model_fences_are_unwrapped(text, file_type, expected):
    from sayvis.web_studio import _remove_single_code_fence
    assert _remove_single_code_fence(text, file_type) == expected
