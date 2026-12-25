import base64
import io
import os
import sys
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.config import Settings  # noqa: E402
from sayvis.voice import InvalidAudio, LocalSpeech, VoiceBusy, decode_pcm, synthesize_persian  # noqa: E402

TOKEN = "setup-token-for-voice-test-is-long-enough"


@pytest.fixture
def client(tmp_path):
    app = create_app(Settings(database_path=tmp_path / "voice.db", setup_token=TOKEN, secure_cookie=False))
    with TestClient(app) as c:
        yield c


def login(client):
    result = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک",
                         "password": "strong-test-password", "setup_token": TOKEN})
    assert result.status_code == 201
    return {"X-CSRF-Token": result.json()["csrf"]}


def test_permissions_and_optional_status(client):
    status = client.get("/api/voice/status")
    assert status.status_code == 401
    assert "microphone=(self)" in status.headers["permissions-policy"]
    assert "camera=()" in status.headers["permissions-policy"]
    assert "media-src 'self' blob:" in status.headers["content-security-policy"]
    login(client)
    data = client.get("/api/voice/status").json()
    assert data["offline"] is True
    assert not data["asr"]["available"] and data["asr"]["reason"] == "model_missing"
    assert not data["llm"]["available"]


def test_voice_endpoints_require_session_csrf_and_validated_audio(client, monkeypatch):
    pcm = b"\x10\x00" * 4000
    encoded = base64.b64encode(pcm).decode()
    assert client.post("/api/voice/transcribe", json={"audio_base64": encoded}).status_code == 401
    headers = login(client)
    speech = client.app.state.voice_speech
    seen = []
    monkeypatch.setattr(speech, "transcribe", lambda raw: seen.append(raw) or "سلام")
    assert client.post("/api/voice/transcribe", json={"audio_base64": encoded}).status_code == 403
    assert client.post("/api/voice/transcribe", headers={**headers, "Origin": "https://evil.example"},
                       json={"audio_base64": encoded}).status_code == 403
    response = client.post("/api/voice/transcribe", headers=headers, json={"audio_base64": encoded})
    assert response.json() == {"text": "سلام"} and seen == [pcm]
    assert client.post("/api/voice/transcribe", headers=headers, json={"audio_base64": "@@@@"}).status_code == 422
    assert client.post("/api/voice/transcribe", headers=headers, json={"audio_base64": base64.b64encode(b"x" * 6401).decode()}).status_code == 422
    assert client.post("/api/voice/transcribe", headers=headers, json={"audio_base64": "x" * 260000}).status_code == 422
    assert client.post("/api/voice/transcribe", headers=headers, json={"audio_base64": "x" * 310000}).status_code == 413
    assert client.post("/api/voice/synthesize", json={"text": "سلام"}).status_code == 403
    assert client.post("/api/voice/respond", json={"text": "سلام"}).status_code == 403
    assert client.post("/api/voice/respond", headers=headers, json={"text": "سلام"}).status_code == 503


def test_voice_reply_and_speech_are_ephemeral_and_use_shared_model(client, monkeypatch):
    headers = login(client)
    speech = client.app.state.voice_speech
    model = client.app.state.team_runner.model
    calls = []
    monkeypatch.setattr(model, "status", lambda: {"available": True, "model_label": "test", "loaded": True, "offline": True, "reason": ""})
    class Reservation:
        model_id = "test"
        label = "test"
        def release(self):
            pass
    monkeypatch.setattr(model, "reserve", lambda: Reservation())
    monkeypatch.setattr(model, "complete", lambda system, prompt: calls.append((system, prompt)) or "پاسخ آزمایشی")
    monkeypatch.setattr(speech, "synthesize_with_info", lambda text: (b"RIFFtest" + text.encode(), {"engine": "espeak", "fallback": False, "reason": ""}))
    phrase = "متن خصوصی صوتی که نباید در پایگاه‌داده ثبت شود"
    before = client.get("/api/activity").json()
    result = client.post("/api/voice/respond", headers=headers, json={"text": phrase, "history": [{"role": "user", "text": "پیام قبلی"}]})
    assert result.status_code == 200 and result.json()["text"] == "پاسخ آزمایشی"
    assert phrase in calls[0][1] and "پیام قبلی" in calls[0][1]
    assert "no web" in calls[0][0]
    audio = client.post("/api/voice/synthesize", headers=headers, json={"text": result.json()["text"]})
    assert audio.status_code == 200 and base64.b64decode(audio.json()["audio_base64"]).startswith(b"RIFF")
    assert client.get("/api/activity").json() == before
    with client.app.state.database.connect() as db:
        for line in db.iterdump():
            assert phrase not in line
    assert client.post("/api/voice/respond", headers=headers, json={"text": " "}).status_code == 422
    assert client.post("/api/voice/synthesize", headers=headers, json={"text": "x" * 601}).status_code == 422
    assert client.post("/api/voice/respond", headers=headers, json={"text": "x", "history": [{"role": "system", "text": "secret"}]}).status_code == 422


def test_decode_limits():
    assert len(decode_pcm(base64.b64encode(b"\0" * 6400).decode())) == 6400
    for data in ("@@@@", base64.b64encode(b"x").decode(), base64.b64encode(b"x" * 192002).decode()):
        with pytest.raises(InvalidAudio):
            decode_pcm(data)


def test_real_espeak_persian_wav():
    pytest.importorskip("espeakng_loader")
    audio = synthesize_persian("سلام. این یک آزمایش صدای فارسی است.")
    with wave.open(io.BytesIO(audio), "rb") as wav:
        assert wav.getframerate() > 0 and wav.getnchannels() == 1 and wav.getnframes() > wav.getframerate()


def test_real_whisper_optional(tmp_path):
    path = os.environ.get("SAYVIS_TEST_WHISPER_MODEL")
    if not path:
        pytest.skip("Set SAYVIS_TEST_WHISPER_MODEL to run the real offline speech model")
    pytest.importorskip("faster_whisper")
    import numpy as np
    speech = LocalSpeech(Settings(database_path=tmp_path / "unused.db", speech_model_path=Path(path)))
    assert speech.status()["asr"]["available"]
    # Synthetic Persian verifies integration, not recognition accuracy.
    pytest.importorskip("espeakng_loader")
    with wave.open(io.BytesIO(synthesize_persian("سلام. این یک آزمایش فارسی است.")), "rb") as wav:
        rate = wav.getframerate()
        values = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32)
    resampled = np.interp(np.arange(round(len(values) * 16000 / rate)) * rate / 16000, np.arange(len(values)), values).astype("<i2")
    text = speech.transcribe(resampled.tobytes())
    assert isinstance(text, str) and text.strip()
    assert speech.status()["asr"]["loaded"]
    assert speech.transcribe(b"\0" * 6400) == ""
    speech._lock.acquire()
    try:
        with pytest.raises(VoiceBusy):
            speech.transcribe(resampled.tobytes())
    finally:
        speech._lock.release()
