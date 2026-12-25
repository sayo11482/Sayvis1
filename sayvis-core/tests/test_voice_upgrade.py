import asyncio
import io
import json
import os
import sys
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.body_limit import VoiceBodyLimitMiddleware  # noqa: E402
from sayvis.config import Settings  # noqa: E402
from sayvis.voice import LocalSpeech, VoiceError  # noqa: E402


def test_piper_configuration_never_silently_falls_back(tmp_path, monkeypatch):
    model = tmp_path / "model.onnx"
    config = tmp_path / "model.onnx.json"
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", piper_model_path=model, piper_fallback_to_espeak=False))
    assert speech.status()["tts"]["reason"] == "model_missing"
    with pytest.raises(VoiceError):
        speech.synthesize("سلام")
    model.write_bytes(b"placeholder model")
    config.write_text(json.dumps({"language": {"code": "en_US"}}))
    import sayvis.voice as voice
    original = voice.importlib.util.find_spec
    monkeypatch.setattr(voice.importlib.util, "find_spec", lambda name: object() if name == "piper" else original(name))
    assert speech.status()["tts"]["reason"] == "invalid_config"
    config.write_text(json.dumps({"language": {"code": "faux"}}))
    assert speech.status()["tts"]["reason"] == "invalid_config"
    config.write_text(json.dumps({"language": {"code": "fa_IR"}}))
    assert speech.status()["tts"]["available"]

    class FakePiper:
        def synthesize_wav(self, text, wav):
            assert text == "سلام"
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(16000)
            wav.writeframes(b"\x10\x00" * 1000)
    speech._piper = FakePiper()
    with wave.open(io.BytesIO(speech.synthesize("سلام")), "rb") as wav:
        assert wav.getnchannels() == 1 and wav.getnframes() == 1000
    assert speech.status()["tts"]["loaded"] is True


def test_piper_fallback_is_explicit_for_missing_model_and_runtime_failure(tmp_path, monkeypatch):
    import sayvis.voice as voice
    model = tmp_path / "model.onnx"
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", piper_model_path=model))
    original = voice.importlib.util.find_spec
    monkeypatch.setattr(voice.importlib.util, "find_spec", lambda name: object() if name in ("piper", "espeakng_loader") else original(name))
    monkeypatch.setattr(voice, "synthesize_persian", lambda text: b"fallback-wav")
    status = speech.status()["tts"]
    assert status["available"] and status["fallback"] and status["engine"] == "espeak"
    assert status["preferred_engine"] == "piper" and status["reason"] == "model_missing"
    assert speech.synthesize_with_info("سلام") == (b"fallback-wav", {"engine": "espeak", "fallback": True, "reason": "model_missing"})
    model.write_bytes(b"placeholder")
    Path(str(model) + ".json").write_text(json.dumps({"language": {"code": "fa_IR"}}))
    assert speech.status()["tts"]["engine"] == "piper"
    def fail(_text):
        raise VoiceError("load failed")
    monkeypatch.setattr(speech, "_synthesize_piper", fail)
    assert speech.synthesize_with_info("سلام") == (b"fallback-wav", {"engine": "espeak", "fallback": True, "reason": "synthesis_failed"})


def test_real_piper_when_model_is_supplied(tmp_path):
    path = os.getenv("SAYVIS_TEST_PIPER_MODEL")
    if not path:
        pytest.skip("Set SAYVIS_TEST_PIPER_MODEL to run real offline neural TTS")
    pytest.importorskip("piper")
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", piper_model_path=Path(path)))
    assert speech.status()["tts"]["available"]
    data = speech.synthesize("سلام! من سایویس هستم. چطور می‌توانم کمکتان کنم؟")
    with wave.open(io.BytesIO(data), "rb") as wav:
        assert wav.getnchannels() == 1 and wav.getsampwidth() == 2
        assert wav.getnframes() > wav.getframerate()
        assert any(wav.readframes(wav.getnframes()))
    assert speech.status()["tts"]["loaded"]


def test_streamed_body_without_length_is_limited_before_json_parsing():
    async def run(chunks, headers=()):
        sent, received = [], []
        queue = [{"type": "http.request", "body": b, "more_body": i != len(chunks) - 1} for i, b in enumerate(chunks)]
        async def receive():
            return queue.pop(0) if queue else {"type": "http.disconnect"}
        async def send(message):
            sent.append(message)
        async def app(_scope, recv, out):
            received.append((await recv())["body"])
            await out({"type": "http.response.start", "status": 204, "headers": []})
            await out({"type": "http.response.body", "body": b""})
        scope = {"type": "http", "path": "/api/voice/transcribe", "method": "POST", "headers": list(headers)}
        await VoiceBodyLimitMiddleware(app, limit=10)(scope, receive, send)
        return sent[0]["status"], received
    assert asyncio.run(run([b"12345", b"67890"])) == (204, [b"1234567890"])
    assert asyncio.run(run([b"12345", b"678901"])) == (413, [])
    assert asyncio.run(run([b"x"], [(b"content-length", b"-1")])) == (400, [])
    assert asyncio.run(run([b"x"], [(b"content-length", b"999")])) == (413, [])


def test_fallback_is_reported_in_voice_api(tmp_path, monkeypatch):
    import sayvis.voice as voice
    original = voice.importlib.util.find_spec
    monkeypatch.setattr(voice.importlib.util, "find_spec", lambda name: object() if name == "espeakng_loader" else original(name))
    monkeypatch.setattr(voice, "synthesize_persian", lambda _text: b"test-wav")
    app = create_app(Settings(database_path=tmp_path / "x.db", secure_cookie=False,
                              setup_token="setup-token-long-enough-for-a-test", piper_model_path=tmp_path / "missing.onnx"))
    with TestClient(app) as client:
        setup = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک",
                            "password": "strong-test-password", "setup_token": "setup-token-long-enough-for-a-test"})
        assert setup.status_code == 201
        headers = {"X-CSRF-Token": setup.json()["csrf"]}
        status = client.get("/api/voice/status").json()["tts"]
        assert status["available"] and status["preferred_engine"] == "piper" and status["fallback"]
        result = client.post("/api/voice/synthesize", headers=headers, json={"text": "سلام"})
        assert result.status_code == 200
        assert {key: result.json()[key] for key in ("engine", "fallback", "reason")} == {
            "engine": "espeak", "fallback": True, "reason": "model_missing"}


def test_limit_response_has_security_headers(tmp_path):
    app = create_app(Settings(database_path=tmp_path / "x.db", secure_cookie=False))
    with TestClient(app) as client:
        response = client.post("/api/voice/transcribe", content=b"x" * 300_001,
                               headers={"Content-Type": "application/json"})
        assert response.status_code == 413
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["cache-control"] == "no-store"
