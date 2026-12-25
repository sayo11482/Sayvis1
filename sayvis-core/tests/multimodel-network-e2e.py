"""Exercise real model switching and speech on a disposable loopback server.

Requires a fresh test owner, configured default + second GGUF, Whisper and
tiny-ava; it also tests Vosk when available. This switches the model; never point
it at a real owner's server. The WAV is synthetic/test-only and <= 6 seconds.
This is an integration test, not a measure of answer or speech accuracy.
"""
import base64
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import threading
import time
from urllib.parse import urlsplit
import wave

import httpx2 as httpx
import numpy as np

url = urlsplit(os.environ["SAYVIS_TEST_BASE_URL"])
if url.scheme != "http" or url.hostname not in {"127.0.0.1", "localhost", "::1"}:
    raise SystemExit("Use a disposable loopback test server only")
base = os.environ["SAYVIS_TEST_BASE_URL"].rstrip("/")
second = os.environ.get("SAYVIS_TEST_SECOND_MODEL_ID", "qwen-coder-1.5b")
pid = int(os.environ["SAYVIS_TEST_PID"]) if os.environ.get("SAYVIS_TEST_PID") else None
sample = os.environ["SAYVIS_TEST_WHISPER_AUDIO"]
with wave.open(sample, "rb") as wav:
    assert wav.getsampwidth() == 2
    rate, channels = wav.getframerate(), wav.getnchannels()
    values = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32).reshape(-1, channels).mean(axis=1)
if rate != 16000:
    values = np.interp(np.arange(round(len(values) * 16000 / rate)) * rate / 16000, np.arange(len(values)), values)
raw = np.clip(values[:96000], -32768, 32767).astype("<i2").tobytes()
audio = base64.b64encode(raw).decode("ascii")


def rss_mib():
    if not pid:
        return None
    text = Path(f"/proc/{pid}/status").read_text()
    line = next(line for line in text.splitlines() if line.startswith("VmRSS:"))
    return int(line.split()[1]) / 1024


def rss_display():
    value = rss_mib()
    return round(value) if value is not None else "not measured"


def mapped_models():
    if not pid:
        return set()
    lines = Path(f"/proc/{pid}/maps").read_text().splitlines()
    return {line.split()[-1] for line in lines if ".gguf" in line and "/" in line.split()[-1]}


peak = [0.0]
stop = threading.Event()


def sample_rss():
    while not stop.wait(0.2):
        peak[0] = max(peak[0], rss_mib() or 0)


sampler = threading.Thread(target=sample_rss, daemon=True)
sampler.start()
try:
    with httpx.Client(base_url=base, timeout=180) as client:
        response = client.post("/api/auth/login", json={"username": os.environ["SAYVIS_TEST_USERNAME"], "password": os.environ["SAYVIS_TEST_PASSWORD"]})
        response.raise_for_status()
        auth = response.json()
        headers = {"X-CSRF-Token": auth["csrf"]}
        if auth.get("demo_mode"):
            headers["X-Sayvis-Preview-Session"] = auth["preview_session"]
        client.headers.update(headers)
        models = client.get("/api/models").json()
        assert {"default", second} <= {item["id"] for item in models["models"] if item["available"]}
        assert client.put("/api/models/selected", json={"model_id": "default"}).status_code == 200

        # Keep both speech engines and the neural TTS loaded while switching.
        speech = client.post("/api/voice/transcribe", json={"audio_base64": audio, "engine": "whisper"})
        speech.raise_for_status()
        assert isinstance(speech.json()["text"], str)
        status = client.get("/api/voice/status").json()
        assert status["asr"]["engines"]["whisper"]["loaded"]
        if status["asr"]["engines"].get("vosk", {}).get("available"):
            speech = client.post("/api/voice/transcribe", json={"audio_base64": audio, "engine": "vosk"})
            speech.raise_for_status()
            assert client.get("/api/voice/status").json()["asr"]["engines"]["vosk"]["loaded"]
        synthesis = client.post("/api/voice/synthesize", json={"text": "سلام. این صدای آزمایشی است.", "voice": "parisa"})
        synthesis.raise_for_status()
        assert synthesis.json()["engine"] == "tinyava" and not synthesis.json()["fallback"]
        assert client.get("/api/voice/status").json()["tts"]["loaded"]
        print("Speech engines loaded; RSS MiB:", rss_display())

        def reply():
            return client.post("/api/voice/respond", json={"text": "سلام، یک جمله کوتاه بگو."})

        small = reply()
        small.raise_for_status()
        assert small.json()["model_id"] == "default" and small.json()["text"].strip()
        if pid:
            assert len(mapped_models()) == 1
        print("Default model + speech RSS MiB:", rss_display())

        switched = client.put("/api/models/selected", json={"model_id": second})
        switched.raise_for_status()
        assert switched.json()["selected_model_id"] == second and not switched.json()["loaded"]
        if pid:
            assert not mapped_models(), "old GGUF still mapped after close"
        print("After unload RSS MiB:", rss_display())
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(reply)
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline and not client.get("/api/models").json()["busy"]:
                assert not future.done(), "inference completed before busy state was observed"
                time.sleep(.05)
            assert client.get("/api/models").json()["busy"]
            assert client.put("/api/models/selected", json={"model_id": "default"}).status_code == 409
            large = future.result(timeout=180)
        large.raise_for_status()
        assert large.json()["model_id"] == second and large.json()["text"].strip()
        if pid:
            assert len(mapped_models()) == 1
        print("Second model + speech RSS MiB:", rss_display())

        switched = client.put("/api/models/selected", json={"model_id": "default"})
        switched.raise_for_status()
        assert not switched.json()["loaded"]
        if pid:
            assert not mapped_models(), "second GGUF still mapped after close"
        small = reply()
        small.raise_for_status()
        assert small.json()["model_id"] == "default" and small.json()["text"].strip()
        if pid:
            assert len(mapped_models()) == 1
        print("Default reloaded + speech RSS MiB:", rss_display())
        print("PASS: real switch both ways, 409 during inference, speech engines retained; peak server RSS MiB:", round(peak[0]) if pid else "not measured")
finally:
    stop.set()
    sampler.join(timeout=2)
