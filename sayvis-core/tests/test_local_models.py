import importlib.machinery
import json
import sys
import threading
import time
import types
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.config import LocalModelConfig, Settings, parse_local_models  # noqa: E402
from sayvis.local_ai import LocalModel, LocalModelBusy, LocalModelError  # noqa: E402

TOKEN = "setup-token-for-multiple-model-tests"
PASSWORD = "strong-test-password"


def settings_for(tmp_path):
    small, coder = tmp_path / "qwen3-small.gguf", tmp_path / "coder.gguf"
    small.write_bytes(b"GGUF-test-small")
    coder.write_bytes(b"GGUF-test-coder")
    return Settings(database_path=tmp_path / "private.db", setup_token=TOKEN, secure_cookie=False,
                    local_model_path=small, local_model_label="Qwen3 small", local_model_context=1024,
                    local_models=(LocalModelConfig("coder", "Coder 1.5B", coder, "generic", "کدنویسی آزمایشی"),
                                  LocalModelConfig("missing", "Missing", tmp_path / "missing.gguf")))


def runtime_present(monkeypatch):
    monkeypatch.setattr("sayvis.local_ai.importlib.util.find_spec", lambda name: object())


def login(client):
    result = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": PASSWORD, "setup_token": TOKEN})
    assert result.status_code == 201
    return {"X-CSRF-Token": result.json()["csrf"]}


def test_catalogue_parser_is_bounded_and_server_controlled(tmp_path, monkeypatch):
    path = str(tmp_path / "model.gguf")
    entry = {"id": "coder-1.5b", "label": "Coder", "path": path, "family": "generic", "description": "کد"}
    assert parse_local_models(json.dumps([entry]))[0].path == Path(path)
    for bad in (
        "not-json", json.dumps([entry] * 9), json.dumps([entry, entry]),
        json.dumps([{**entry, "id": "../etc"}]), json.dumps([{**entry, "id": "default"}]),
        json.dumps([{**entry, "path": "https://example.com/model.gguf"}]),
        json.dumps([{**entry, "path": "relative.gguf"}]),
        json.dumps([{**entry, "path": str(tmp_path / "model.py")}]),
        json.dumps([{**entry, "family": "execute"}]), json.dumps([{**entry, "other": "value"}]),
        json.dumps([{**entry, "label": "x" * 101}]),
    ):
        with pytest.raises(ValueError):
            parse_local_models(bad)
    monkeypatch.setenv("SAYVIS_LOCAL_MODELS", json.dumps([entry]))
    monkeypatch.setenv("SAYVIS_LOCAL_MODEL_DEFAULT", "coder-1.5b")
    assert Settings.from_env().local_models[0].id == "coder-1.5b"
    with pytest.raises(ValueError):
        LocalModel(Settings(database_path=tmp_path / "x.db", local_models=parse_local_models(json.dumps([entry])), local_model_default="not-present"))


def test_model_api_permissions_validation_shared_state_and_restart(tmp_path, monkeypatch):
    runtime_present(monkeypatch)
    settings = settings_for(tmp_path)
    app = create_app(settings)
    with TestClient(app) as client:
        assert client.get("/api/models").status_code == 401
        assert client.put("/api/models/selected", json={"model_id": "coder"}).status_code == 401
        headers = login(client)
        status = client.get("/api/models").json()
        assert status["selected_model_id"] == "default" and status["available"] and not status["loaded"]
        assert [item["id"] for item in status["models"]] == ["default", "coder", "missing"]
        assert not status["models"][-1]["available"]
        assert str(tmp_path) not in json.dumps(status, ensure_ascii=False)
        assert client.put("/api/models/selected", json={"model_id": "coder"}).status_code == 403
        assert client.put("/api/models/selected", headers={**headers, "Origin": "https://evil.example"}, json={"model_id": "coder"}).status_code == 403
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "/etc/passwd"}).status_code == 422
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "coder", "path": "/tmp/evil.gguf"}).status_code == 422
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "not-in-catalog"}).status_code == 404
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "missing"}).status_code == 503
        selected = client.put("/api/models/selected", headers=headers, json={"model_id": "coder"})
        assert selected.status_code == 200 and selected.json()["selected_model_id"] == "coder"
        assert client.get("/api/team/status").json()["selected_model_id"] == "coder"
        assert client.get("/api/voice/status").json()["llm"]["selected_model_id"] == "coder"
        assert client.post("/api/missions", headers=headers, json={"title": "keep data"}).status_code == 201
    # The selection is process-local; existing SQLite data is not modified.
    with TestClient(create_app(settings)) as second:
        assert second.post("/api/auth/login", json={"username": "owner", "password": PASSWORD}).status_code == 200
        assert second.get("/api/models").json()["selected_model_id"] == "default"
        assert second.get("/api/missions").json()[0]["title"] == "keep data"


def test_one_model_at_a_time_profiles_and_failed_close(tmp_path, monkeypatch):
    settings = settings_for(tmp_path)
    events = []
    class FakeLlama:
        def __init__(self, model_path, **kwargs):
            assert not any(event == "loaded-but-not-closed" for event in events)
            events.append("loaded-but-not-closed")
            self.path = model_path
        def close(self):
            events.remove("loaded-but-not-closed")
            events.append("closed")
        def create_chat_completion(self, **kwargs):
            events.append(kwargs)
            return {"choices": [{"message": {"content": "<think>private</think> جواب"}}]}
    fake = types.ModuleType("llama_cpp")
    fake.__spec__ = importlib.machinery.ModuleSpec("llama_cpp", loader=None)
    fake.Llama = FakeLlama
    monkeypatch.setitem(sys.modules, "llama_cpp", fake)
    model = LocalModel(settings)
    assert model.complete("system", "prompt") == "جواب"
    assert model.status()["loaded"]
    qwen_args = next(item for item in events if isinstance(item, dict))
    assert qwen_args["messages"][1]["content"].endswith("/no_think")
    model.select("coder")
    assert "closed" in events and not model.status()["loaded"]
    assert model.complete("system", "prompt") == "جواب"
    coder_args = [item for item in events if isinstance(item, dict)][-1]
    assert not coder_args["messages"][1]["content"].endswith("/no_think")
    assert coder_args["temperature"] == 0.3
    # If releasing the previous model fails, never load the new one or change ID.
    monkeypatch.setattr(model._model, "close", lambda: (_ for _ in ()).throw(RuntimeError("release failed")))
    with pytest.raises(LocalModelError):
        model.select("default")
    assert model.status()["selected_model_id"] == "coder" and not model.status()["loaded"]
    assert model.status()["reason"] == "release_failed" and not model.status()["available"]
    with pytest.raises(LocalModelError):
        model.select("default")
    with pytest.raises(LocalModelError):
        model.complete("system", "prompt")


def test_switch_refused_during_inference_or_reserved_run(tmp_path, monkeypatch):
    runtime_present(monkeypatch)
    model = LocalModel(settings_for(tmp_path))
    lease = model.reserve()
    with pytest.raises(LocalModelBusy):
        model.select("coder")
    lease.release(); lease.release()  # idempotent, never decrement twice
    assert not model.status()["busy"]
    entered, release = threading.Event(), threading.Event()
    class Blocking:
        def create_chat_completion(self, **kwargs):
            entered.set()
            assert release.wait(5)
            return {"choices": [{"message": {"content": "ready"}}]}
        def close(self):
            pass
    model._model = Blocking()
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(model.complete, "system", "prompt")
        assert entered.wait(2)
        with pytest.raises(LocalModelBusy):
            model.select("coder")
        release.set()
        assert future.result(5) == "ready"
    assert model.select("coder")["selected_model_id"] == "coder"


def wait_for_terminal(client, room_id):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        run = client.get(f"/api/team/rooms/{room_id}").json()["run"]
        if run and run["status"] in ("completed", "failed", "cancelled"):
            return run
        time.sleep(.01)
    raise AssertionError("team run did not finish")


def test_team_reserves_selection_across_agent_and_summary_and_releases_on_failure(tmp_path, monkeypatch):
    runtime_present(monkeypatch)
    app = create_app(settings_for(tmp_path))
    with TestClient(app) as client:
        headers = login(client)
        agent = client.post("/api/team/agents", headers=headers, json={"name": "منتقد", "specialty": "کد", "learning_mission": "بررسی کد"}).json()
        room = client.post("/api/team/rooms", headers=headers, json={"title": "پروژه", "brief": "بررسی", "agent_ids": [agent["id"]]}).json()
        entered = [threading.Event(), threading.Event()]
        releases = [threading.Event(), threading.Event()]
        calls = []
        def complete(_system, _prompt):
            index = len(calls)
            calls.append(app.state.local_model.status()["selected_model_id"])
            entered[index].set()
            assert releases[index].wait(5)
            return "پاسخ آزمایشی"
        monkeypatch.setattr(app.state.local_model, "complete", complete)
        start = client.post(f"/api/team/rooms/{room['id']}/runs", headers=headers, json={"agent_ids": [agent["id"]]})
        assert start.status_code == 202 and entered[0].wait(2)
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "coder"}).status_code == 409
        releases[0].set()
        assert entered[1].wait(2)
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "coder"}).status_code == 409
        releases[1].set()
        assert wait_for_terminal(client, room["id"])["status"] == "completed"
        deadline = time.monotonic() + 2
        while app.state.local_model.status()["busy"] and time.monotonic() < deadline:
            time.sleep(.01)
        assert calls == ["default", "default"]
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "coder"}).status_code == 200
        monkeypatch.setattr(app.state.local_model, "complete", lambda *_: (_ for _ in ()).throw(LocalModelError("broken")))
        assert client.post(f"/api/team/rooms/{room['id']}/runs", headers=headers, json={"agent_ids": [agent["id"]]}).status_code == 202
        assert wait_for_terminal(client, room["id"])["status"] == "failed"
        deadline = time.monotonic() + 2
        while app.state.local_model.status()["busy"] and time.monotonic() < deadline:
            time.sleep(.01)
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "default"}).status_code == 200


def test_voice_reservation_blocks_switch_and_returns_model_identity(tmp_path, monkeypatch):
    runtime_present(monkeypatch)
    app = create_app(settings_for(tmp_path))
    entered, release = threading.Event(), threading.Event()
    def complete(_system, _prompt):
        entered.set()
        assert release.wait(5)
        return "سلام"
    monkeypatch.setattr(app.state.local_model, "complete", complete)
    with TestClient(app) as client:
        headers = login(client)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(client.post, "/api/voice/respond", headers=headers, json={"text": "سلام"})
            assert entered.wait(2)
            assert client.get("/api/models").json()["busy"]
            assert client.put("/api/models/selected", headers=headers, json={"model_id": "coder"}).status_code == 409
            release.set()
            result = future.result(5)
        assert result.status_code == 200 and result.json() == {"text": "سلام", "model_id": "default", "model_label": "Qwen3 small"}
        assert client.put("/api/models/selected", headers=headers, json={"model_id": "coder"}).status_code == 200


def test_optional_reservation_fails_closed_while_other_work_is_reserved(tmp_path, monkeypatch):
    runtime_present(monkeypatch)
    model = LocalModel(settings_for(tmp_path))
    first = model.reserve_if_idle()
    with pytest.raises(LocalModelBusy):
        model.reserve_if_idle()
    with pytest.raises(LocalModelBusy):
        model.select('coder')
    first.release()
    assert not model.status()['busy']
    second = model.reserve_if_idle()
    assert second.model_id == 'default'
    second.release()
