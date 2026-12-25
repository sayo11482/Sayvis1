"""Optional neural-voice contracts; real model test is opt-in and not an accuracy benchmark."""
import base64
import io
import os
import threading
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from sayvis.app import create_app
from sayvis.config import Settings
from sayvis.tiny_ava import REQUIRED_FILES, TinyAva, TinyAvaError, _persian_words, normalize_text, split_chunks
from sayvis.voice import LocalSpeech, VoiceError


@pytest.mark.parametrize(("text", "expected"), [
    ("۲۵ هزار تومان", "بیست و پنج هزار تومان"),
    ("-۲۵٬۰۰۰", "منفی بیست و پنج هزار"),
    ("۱۲٫۰۵ درصد", "دوازده ممیز صفر پنج درصد"),
    ("1,234.50", "یک هزار و دویست و سی و چهار ممیز پنج صفر"),
    ("00123", "صفر صفر یک دو سه"),
    ("۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۶", "یک دو سه چهار پنج شش هفت هشت نه صفر یک دو سه چهار پنج شش"),
    ("۲۰۲۶-۰۹-۱۴", "دو هزار و بیست و شش خط تیره صفر نه خط تیره چهارده"),
    ("از ۰۱/۰۲/۲۰۲۵", "از صفر یک اسلش صفر دو اسلش دو هزار و بیست و پنج"),
    ("3+5=8", "سه به علاوه پنج مساوی هشت"),
    ("AI مدل۱۲", "AI مدل دوازده"),
    ("سلام، خوبید؟", "سلام, خوبید?"),
])
def test_number_and_mixed_script_normalization(text, expected):
    assert normalize_text(text) == expected


def test_chunking_does_not_lose_long_words_or_sentence_punctuation():
    text = "آ" * 220 + " سلام. " + "ب" * 130 + " خوبید؟"
    chunks = split_chunks(normalize_text(text), limit=90)
    assert all(len(chunk) <= 90 for chunk in chunks)
    assert "".join(chunks).replace(" ", "") == normalize_text(text).replace(" ", "")
    assert _persian_words("ketAb-e man")  # Both words and ezafe are retained.


def test_phonemes_audio_limits_and_unsupported_characters():
    np = pytest.importorskip("numpy")
    class FakeSession:
        def __init__(self):
            self.inputs = []
            self.audio = np.ones((1, 1200), dtype=np.float32) * .1
        def run(self, _outputs, inputs):
            self.inputs.append(inputs)
            return [self.audio]
    engine = TinyAva.__new__(TinyAva)
    engine.lexicon = {"hello": "h ə l ˈoʊ"}
    engine._g2p = lambda _text: "salAm"
    engine.tts = FakeSession()
    wav_data = engine.synthesize("سلام hello. " + "سلام " * 70, "mana")
    assert len(engine.tts.inputs) > 1
    assert all(int(call["voice"][0]) == 2 for call in engine.tts.inputs)
    with wave.open(io.BytesIO(wav_data), "rb") as wav:
        assert wav.getframerate() == 24000 and wav.getnchannels() == 1 and wav.getsampwidth() == 2
        assert wav.getnframes() > 1200
    for text in ("سلام ☃", "سلام 漢字", "سلام @ کاربر"):
        with pytest.raises(TinyAvaError, match="Unsupported"):
            engine.synthesize(text)
    with pytest.raises(TinyAvaError, match="Unknown voice"):
        engine.synthesize("سلام", "invalid")
    engine.tts.audio = np.zeros((1, 1200), dtype=np.float32)
    with pytest.raises(TinyAvaError, match="Silent"):
        engine.synthesize("سلام")
    engine.tts.audio = np.array([[float("nan")]], dtype=np.float32)
    with pytest.raises(TinyAvaError, match="Invalid"):
        engine.synthesize("سلام")


def test_g2p_loop_retries_bounded_smaller_spans_without_truncating():
    np = pytest.importorskip("numpy")
    class Encoder:
        def run(self, _outputs, values):
            return [values["input_ids"]]
    class Decoder:
        def run(self, _outputs, values):
            source = bytes(int(v) - 3 for v in values["encoder_hidden_states"][0] if 3 <= v <= 258)
            generated = values["decoder_input_ids"].shape[1]
            token = ord("x") + 3 if b" " in source or generated == 1 else 1
            logits = np.zeros((1, 1, 259), dtype=np.float32)
            logits[0, 0, token] = 1
            return [logits]
    engine = TinyAva.__new__(TinyAva)
    engine.encoder, engine.decoder = Encoder(), Decoder()
    assert engine._g2p("one two three four") == "x x x x"
    # A single runaway word cannot be split further and is not truncated.
    class AlwaysLoops(Decoder):
        def run(self, _outputs, _values):
            logits = np.zeros((1, 1, 259), dtype=np.float32)
            logits[0, 0, ord("x") + 3] = 1
            return [logits]
    engine.decoder = AlwaysLoops()
    with pytest.raises(TinyAvaError, match="did not finish"):
        engine._g2p("one")


def test_tinyava_status_and_fallback_are_explicit(tmp_path, monkeypatch):
    import sayvis.voice as voice
    original = voice.importlib.util.find_spec
    monkeypatch.setattr(voice.importlib.util, "find_spec", lambda name: object() if name in ("onnxruntime", "numpy", "espeakng_loader") else original(name))
    monkeypatch.setattr(voice, "synthesize_persian", lambda _text: b"fallback")
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", tinyava_model_dir=tmp_path / "missing"))
    status = speech.status()["tts"]
    assert status["fallback"] and status["engine"] == "espeak" and status["preferred_engine"] == "tinyava"
    assert speech.synthesize_with_info("سلام")[1]["reason"] == "model_missing"
    for name in REQUIRED_FILES:
        (tmp_path / "missing" / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / "missing" / name).write_bytes(b"not a model")
    assert speech.status()["tts"]["engine"] == "tinyava"
    with pytest.raises(VoiceError, match="Unknown neural voice"):
        speech.synthesize_with_info("سلام", "invalid")
    monkeypatch.setattr(speech, "_synthesize_tinyava", lambda *_args: (_ for _ in ()).throw(VoiceError("failed")))
    assert speech.synthesize_with_info("سلام", "mana") == (b"fallback", {"engine": "espeak", "fallback": True, "reason": "synthesis_failed"})
    strict = LocalSpeech(Settings(database_path=tmp_path / "x.db", tinyava_model_dir=tmp_path / "missing", tinyava_fallback_to_espeak=False))
    monkeypatch.setattr(strict, "_synthesize_tinyava", lambda *_args: (_ for _ in ()).throw(VoiceError("failed")))
    with pytest.raises(VoiceError):
        strict.synthesize("سلام")
    with pytest.raises(ValueError):
        LocalSpeech(Settings(database_path=tmp_path / "x.db", tinyava_model_dir=tmp_path, tinyava_default_voice="other"))


def test_tinyava_synthesis_is_serialized(tmp_path):
    active = 0
    maximum = 0
    gate = threading.Lock()
    class Engine:
        def synthesize(self, _text, _voice):
            nonlocal active, maximum
            with gate:
                active += 1
                maximum = max(maximum, active)
            time.sleep(.025)
            with gate:
                active -= 1
            return b"test"
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", tinyava_model_dir=tmp_path))
    speech._tinyava = Engine()
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert list(pool.map(lambda _: speech._synthesize_tinyava("سلام", "parisa"), range(4))) == [b"test"] * 4
    assert maximum == 1


def test_voice_selection_api_validation_and_actual_result(tmp_path, monkeypatch):
    app = create_app(Settings(database_path=tmp_path / "x.db", secure_cookie=False, setup_token="setup-token-long-enough-for-a-test"))
    with TestClient(app) as client:
        setup = client.post("/api/auth/setup", json={"username": "owner", "display_name": "مالک", "password": "strong-test-password", "setup_token": "setup-token-long-enough-for-a-test"})
        assert setup.status_code == 201
        headers = {"X-CSRF-Token": setup.json()["csrf"]}
        seen = []
        monkeypatch.setattr(app.state.voice_speech, "synthesize_with_info", lambda text, voice=None: (seen.append((text, voice)) or b"RIFFtest", {"engine": "tinyava", "voice": voice, "fallback": False, "reason": ""}))
        response = client.post("/api/voice/synthesize", headers=headers, json={"text": "سلام", "voice": "mana"})
        assert response.status_code == 200 and response.json()["voice"] == "mana"
        assert base64.b64decode(response.json()["audio_base64"]) == b"RIFFtest" and seen == [("سلام", "mana")]
        assert client.post("/api/voice/synthesize", headers=headers, json={"text": "سلام", "voice": "unknown"}).status_code == 422
        assert client.post("/api/voice/synthesize", json={"text": "سلام", "voice": "mana"}).status_code == 403


def test_real_tinyava_optional(tmp_path):
    path = os.environ.get("SAYVIS_TEST_TINYAVA_MODEL_DIR")
    if not path:
        pytest.skip("Set SAYVIS_TEST_TINYAVA_MODEL_DIR to test actual CPU inference")
    pytest.importorskip("onnxruntime")
    speech = LocalSpeech(Settings(database_path=tmp_path / "x.db", tinyava_model_dir=Path(path), tinyava_fallback_to_espeak=False))
    assert speech.status()["tts"]["available"]
    for voice in ("parisa", "mana"):
        audio, info = speech.synthesize_with_info("سلام، من سایویس هستم. موجودی ۲۵ هزار تومان است.", voice)
        assert info["engine"] == "tinyava" and info["voice"] == voice and not info["fallback"]
        with wave.open(io.BytesIO(audio), "rb") as wav:
            assert wav.getframerate() == 24000 and wav.getnframes() > 24000
            assert any(wav.readframes(wav.getnframes()))
    assert speech.status()["tts"]["loaded"]
    repeated, info = speech.synthesize_with_info("روشن روشن روشن روشن.", "parisa")
    assert info["engine"] == "tinyava" and not info["fallback"] and len(repeated) > 44
