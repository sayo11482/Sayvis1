"""Optional Vosk selection, error handling and actual CPU path; no claim of accuracy."""
import base64
import json
import os
import sys
import types
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from sayvis.app import create_app
from sayvis.config import Settings
from sayvis.voice import LocalSpeech, VoiceBusy, VoiceError

VOSK_FILES = ("am/final.mdl", "conf/model.conf", "conf/mfcc.conf", "graph/HCLr.fst", "graph/Gr.fst",
              "graph/disambig_tid.int", "graph/phones/word_boundary.int", "ivector/final.ie", "ivector/final.mat")


def fake_model(path):
    for item in VOSK_FILES:
        target = path / item
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"fake")


def test_status_does_not_silently_switch_default(tmp_path, monkeypatch):
    import sayvis.voice as voice
    original = voice.importlib.util.find_spec
    monkeypatch.setattr(voice.importlib.util, "find_spec", lambda name: object() if name == "vosk" else original(name))
    fake_model(tmp_path / "vosk")
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", vosk_model_path=tmp_path / "vosk"))
    status = speech.status()["asr"]
    assert status["engine"] == "whisper" and not status["available"]
    assert status["engines"]["vosk"]["available"]
    with pytest.raises(VoiceError):
        speech.transcribe(b"\0" * 6400)  # no automatic fallback to Vosk
    with pytest.raises(ValueError):
        LocalSpeech(Settings(database_path=tmp_path / "x.db", asr_default_engine="invalid"))


def test_vosk_preserves_completed_and_final_results_and_handles_failure(tmp_path, monkeypatch):
    pytest.importorskip("numpy")
    import sayvis.voice as voice
    original = voice.importlib.util.find_spec
    monkeypatch.setattr(voice.importlib.util, "find_spec", lambda name: object() if name == "vosk" else original(name))
    fake_model(tmp_path / "vosk")
    seen = []
    class Recognizer:
        def __init__(self, model, rate):
            seen.append((model, rate))
        def AcceptWaveform(self, raw):
            seen.append(len(raw)); return True
        def Result(self):
            return json.dumps({"text": "سلام"})
        def FinalResult(self):
            return json.dumps({"text": "دوست من"})
    mocked = types.SimpleNamespace(KaldiRecognizer=Recognizer, Model=lambda path: "loaded:" + path, SetLogLevel=lambda level: None)
    monkeypatch.setitem(sys.modules, "vosk", mocked)
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", vosk_model_path=tmp_path / "vosk", asr_default_engine="vosk"))
    assert speech.transcribe(b"\x00\x40" * 4000) == "سلام دوست من"
    assert speech.status()["asr"]["loaded"] and seen[0][1] == 16000
    assert speech.transcribe(b"\0" * 6400) == ""
    speech._lock.acquire()
    try:
        with pytest.raises(VoiceBusy):
            speech.transcribe(b"\x00\x40" * 4000)
    finally:
        speech._lock.release()
    monkeypatch.setattr(Recognizer, "FinalResult", lambda self: "not-json")
    with pytest.raises(VoiceError, match="failed"):
        speech.transcribe(b"\x00\x40" * 4000)


def test_api_optional_engine_selection_requires_valid_session_and_csrf(tmp_path, monkeypatch):
    app = create_app(Settings(database_path=tmp_path / "x.db", secure_cookie=False, setup_token="setup-token-long-enough-for-a-test"))
    with TestClient(app) as client:
        setup = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": "strong-test-password", "setup_token": "setup-token-long-enough-for-a-test"})
        headers = {"X-CSRF-Token": setup.json()["csrf"]}
        audio = base64.b64encode(b"\x00\x40" * 4000).decode()
        calls = []
        monkeypatch.setattr(app.state.voice_speech, "transcribe", lambda raw, engine=None: calls.append((len(raw), engine)) or "سلام")
        assert client.post("/api/voice/transcribe", json={"audio_base64": audio, "engine": "vosk"}).status_code == 403
        result = client.post("/api/voice/transcribe", headers=headers, json={"audio_base64": audio, "engine": "vosk"})
        assert result.status_code == 200 and result.json() == {"text": "سلام"} and calls == [(8000, "vosk")]
        assert client.post("/api/voice/transcribe", headers=headers, json={"audio_base64": audio, "engine": "unknown"}).status_code == 422


def test_real_vosk_optional(tmp_path):
    model, sample = os.environ.get("SAYVIS_TEST_VOSK_MODEL"), os.environ.get("SAYVIS_TEST_VOSK_AUDIO")
    if not model or not sample:
        pytest.skip("Set SAYVIS_TEST_VOSK_MODEL and SAYVIS_TEST_VOSK_AUDIO to test actual CPU inference")
    pytest.importorskip("vosk")
    np = pytest.importorskip("numpy")
    with wave.open(sample, "rb") as wav:
        assert wav.getsampwidth() == 2
        rate, channels = wav.getframerate(), wav.getnchannels()
        raw = wav.readframes(wav.getnframes())
    values = np.frombuffer(raw, dtype="<i2").astype(np.float32).reshape(-1, channels).mean(axis=1)
    if rate != 16000:
        values = np.interp(np.arange(round(len(values) * 16000 / rate)) * rate / 16000, np.arange(len(values)), values)
    raw = np.clip(values[:96000], -32768, 32767).astype("<i2").tobytes()
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", vosk_model_path=Path(model), asr_default_engine="vosk"))
    assert speech.status()["asr"]["available"]
    assert speech.transcribe(raw).strip()
    assert speech.status()["asr"]["loaded"]
