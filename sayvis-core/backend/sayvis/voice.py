"""Optional offline speech engines. Audio and transcripts are never saved here.

The browser sends short 16 kHz mono PCM chunks to this server, not to a speech
provider. In a hosted preview this is still a remote server, not the user's
own device. Both engines are loaded lazily, and no model is downloaded at run
time. The input limits also avoid feeding arbitrary media to a decoder.
"""
from __future__ import annotations

import base64
import binascii
import ctypes
import importlib.util
import io
import json
import logging
import threading
import wave
from pathlib import Path

from .config import Settings

log = logging.getLogger(__name__)
SAMPLE_RATE = 16000
MAX_PCM_BYTES = 6 * SAMPLE_RATE * 2
MIN_PCM_BYTES = SAMPLE_RATE // 5 * 2
_tts_lock = threading.Lock()  # eSpeak's callback and voice are process-global.
_espeak_library = None
_espeak_rate = 0


class VoiceError(Exception):
    pass


class VoiceBusy(VoiceError):
    pass


class InvalidAudio(VoiceError):
    pass


def decode_pcm(value: str) -> bytes:
    try:
        raw = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError, UnicodeEncodeError) as exc:
        raise InvalidAudio("Invalid base64") from exc
    if len(raw) % 2 or not MIN_PCM_BYTES <= len(raw) <= MAX_PCM_BYTES:
        raise InvalidAudio("Invalid audio length")
    return raw


class LocalSpeech:
    def __init__(self, settings: Settings):
        self.path = Path(settings.speech_model_path) if settings.speech_model_path else None
        self.vosk_path = Path(settings.vosk_model_path) if settings.vosk_model_path else None
        self.default_asr = settings.asr_default_engine
        if self.default_asr not in {"whisper", "vosk"}:
            raise ValueError("SAYVIS_ASR_ENGINE must be whisper or vosk")
        self.threads = max(1, min(16, settings.speech_model_threads))
        self.tts_path = Path(settings.piper_model_path) if settings.piper_model_path else None
        self.tts_fallback = settings.piper_fallback_to_espeak
        self.tinyava_path = Path(settings.tinyava_model_dir) if settings.tinyava_model_dir else None
        self.tinyava_voice = settings.tinyava_default_voice
        if self.tinyava_path and self.tinyava_voice not in {"parisa", "mana"}:
            raise ValueError("SAYVIS_TINYAVA_VOICE must be parisa or mana")
        self.tinyava_fallback = settings.tinyava_fallback_to_espeak
        self._model = None
        self._vosk = None
        self._piper = None
        self._tinyava = None
        self._lock = threading.Lock()

    def _tts_status(self) -> dict:
        espeak_installed = importlib.util.find_spec("espeakng_loader") is not None
        if self.tinyava_path is not None:
            from .tiny_ava import REQUIRED_FILES
            present = all((self.tinyava_path / name).is_file() and (self.tinyava_path / name).stat().st_size > 0 for name in REQUIRED_FILES)
            installed = importlib.util.find_spec("onnxruntime") is not None and importlib.util.find_spec("numpy") is not None
            reason = "" if present and installed else ("model_missing" if not present else "runtime_missing")
            common = {"preferred_engine": "tinyava", "voices": ["parisa", "mana"], "default_voice": self.tinyava_voice}
            if reason and self.tinyava_fallback and espeak_installed:
                return {**common, "available": True, "engine": "espeak", "fallback": True,
                        "loaded": _espeak_library is not None, "voice": "eSpeak NG فارسی · جایگزین", "reason": reason}
            return {**common, "available": not reason, "engine": "tinyava", "fallback": False,
                    "loaded": self._tinyava is not None, "voice": "tiny-ava v2 فارسی · آزمایشی · پریسا / مانا", "reason": reason}
        if self.tts_path is None:
            return {"available": espeak_installed, "engine": "espeak", "preferred_engine": "espeak",
                    "loaded": _espeak_library is not None, "fallback": False,
                    "voice": "eSpeak NG فارسی (مصنوعی)", "reason": "" if espeak_installed else "runtime_missing"}
        config_path = Path(str(self.tts_path) + ".json")
        if not self.tts_path.is_file() or not config_path.is_file():
            reason = "model_missing"
        elif importlib.util.find_spec("piper") is None:
            reason = "runtime_missing"
        else:
            try:
                # Prevent labeling a non-Persian voice as Persian. Only read a
                # bounded config, and do not parse or load it from the network.
                if config_path.stat().st_size > 100_000:
                    raise ValueError("Voice config too large")
                config = json.loads(config_path.read_text(encoding="utf-8"))
                language = config.get("language", {}).get("code", "").lower().replace("-", "_")
                if language != "fa" and not language.startswith("fa_"):
                    raise ValueError("Not a Persian voice")
                reason = ""
            except (OSError, ValueError, TypeError, AttributeError):
                reason = "invalid_config"
        if reason and self.tts_fallback and espeak_installed:
            return {"available": True, "engine": "espeak", "preferred_engine": "piper", "fallback": True,
                    "loaded": _espeak_library is not None, "voice": "eSpeak NG فارسی · جایگزین", "reason": reason}
        return {"available": not reason, "engine": "piper", "preferred_engine": "piper", "fallback": False,
                "loaded": self._piper is not None, "voice": f"Piper فارسی · {self.tts_path.stem}", "reason": reason}

    def _asr_statuses(self) -> dict:
        # tokenizer.json must be local: faster-whisper otherwise tries the Hub.
        present = bool(self.path and all((self.path / name).is_file() for name in
                                        ("model.bin", "config.json", "tokenizer.json")))
        installed = importlib.util.find_spec("faster_whisper") is not None
        whisper = {"available": present and installed, "loaded": self._model is not None,
                   "model_label": self.path.name if present else "",
                   "reason": "" if present and installed else ("model_missing" if not present else "runtime_missing")}
        engines = {"whisper": whisper}
        if self.vosk_path is not None or self.default_asr == "vosk":
            # Checks for the tested small Persian model, not a guarantee that a
            # local model is healthy or its transcription is accurate.
            required = ("am/final.mdl", "conf/model.conf", "conf/mfcc.conf", "graph/HCLr.fst", "graph/Gr.fst",
                        "graph/disambig_tid.int", "graph/phones/word_boundary.int", "ivector/final.ie", "ivector/final.mat")
            present = bool(self.vosk_path and all((self.vosk_path / name).is_file() for name in required))
            installed = importlib.util.find_spec("vosk") is not None
            engines["vosk"] = {"available": present and installed, "loaded": self._vosk is not None,
                               "model_label": self.vosk_path.name if present else "",
                               "reason": "" if present and installed else ("model_missing" if not present else "runtime_missing")}
        return engines

    def status(self) -> dict:
        engines = self._asr_statuses()
        return {
            "asr": {**engines[self.default_asr], "engine": self.default_asr, "engines": engines},
            "tts": self._tts_status(),
            "offline": True,
        }

    def transcribe(self, raw: bytes, engine: str | None = None) -> str:
        selected = engine or self.default_asr
        if not self._asr_statuses().get(selected, {}).get("available"):
            raise VoiceError("Selected speech recognition engine unavailable")
        if not self._lock.acquire(blocking=False):
            raise VoiceBusy("Speech recognition busy")
        try:
            import numpy as np
            samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
            # Do not ask Whisper to invent a transcript for digital silence.
            if float(np.sqrt(np.mean(samples * samples))) < 0.002:
                return ""
            if selected == "vosk":
                from vosk import KaldiRecognizer, Model, SetLogLevel
                if self._vosk is None:
                    SetLogLevel(-1)
                    self._vosk = Model(str(self.vosk_path))
                recognizer = KaldiRecognizer(self._vosk, SAMPLE_RATE)
                # A chunk can contain an endpoint; retain its completed result
                # as well as its final remainder instead of discarding words.
                completed = json.loads(recognizer.Result()).get("text", "") if recognizer.AcceptWaveform(raw) else ""
                remainder = json.loads(recognizer.FinalResult()).get("text", "")
                return " ".join(part.strip() for part in (completed, remainder) if isinstance(part, str) and part.strip())[:1200]
            if self._model is None:
                from faster_whisper import WhisperModel
                self._model = WhisperModel(str(self.path), device="cpu", compute_type="int8",
                                           cpu_threads=self.threads, num_workers=1, local_files_only=True)
            segments, _ = self._model.transcribe(
                samples, language="fa", task="transcribe", beam_size=3, vad_filter=False,
                condition_on_previous_text=False, without_timestamps=True,
            )
            return " ".join(segment.text.strip() for segment in segments
                            if segment.text.strip() and segment.no_speech_prob < 0.8)[:1200]
        except VoiceError:
            raise
        except Exception as exc:
            # Do not log audio or its content.
            log.warning("Local speech recognition failed (%s)", type(exc).__name__)
            raise VoiceError("Speech recognition failed") from exc
        finally:
            self._lock.release()

    def synthesize(self, text: str) -> bytes:
        return self.synthesize_with_info(text)[0]

    def synthesize_with_info(self, text: str, voice: str | None = None) -> tuple[bytes, dict]:
        status = self._tts_status()
        if not status["available"]:
            raise VoiceError("Configured speech engine is unavailable")
        if status["engine"] == "espeak":
            return synthesize_persian(text), {"engine": "espeak", "fallback": status["fallback"],
                                             "reason": status["reason"]}
        selected = voice or self.tinyava_voice
        if status["engine"] == "tinyava" and selected not in {"parisa", "mana"}:
            raise VoiceError("Unknown neural voice")
        try:
            if status["engine"] == "tinyava":
                return self._synthesize_tinyava(text, selected), {"engine": "tinyava", "voice": selected, "fallback": False, "reason": ""}
            return self._synthesize_piper(text), {"engine": "piper", "fallback": False, "reason": ""}
        except VoiceError:
            fallback_enabled = self.tinyava_fallback if status["engine"] == "tinyava" else self.tts_fallback
            if not fallback_enabled or importlib.util.find_spec("espeakng_loader") is None:
                raise
            # Report the actual engine for every request rather than silently
            # switching if a configured neural model cannot produce audio.
            return synthesize_persian(text), {"engine": "espeak", "fallback": True, "reason": "synthesis_failed"}

    def _synthesize_tinyava(self, text: str, voice: str) -> bytes:
        with _tts_lock:
            try:
                if self._tinyava is None:
                    from .tiny_ava import TinyAva
                    self._tinyava = TinyAva(self.tinyava_path, threads=self.threads)
                return self._tinyava.synthesize(text, voice)
            except Exception as exc:
                # Never log the text being spoken.
                log.warning("tiny-ava synthesis failed (%s)", type(exc).__name__)
                raise VoiceError("Neural speech synthesis unavailable") from exc

    def _synthesize_piper(self, text: str) -> bytes:
        # Piper and the fallback phonemizer both use eSpeak's process-global
        # state; serialize them and never write a generated WAV to disk.
        with _tts_lock:
            try:
                if self._piper is None:
                    from piper import PiperVoice
                    self._piper = PiperVoice.load(self.tts_path, use_cuda=False)
                output = io.BytesIO()
                with wave.open(output, "wb") as wav:
                    self._piper.synthesize_wav(text, wav)
                data = output.getvalue()
                if not 44 < len(data) <= 16 * 1024 * 1024:
                    raise VoiceError("Invalid synthesized audio length")
                return data
            except VoiceError:
                raise
            except Exception as exc:
                log.warning("Piper synthesis failed (%s)", type(exc).__name__)
                raise VoiceError("Neural speech synthesis unavailable") from exc


def synthesize_persian(text: str) -> bytes:
    """Render plain UTF-8 text as WAV using the bundled, offline eSpeak NG.

    Synchronous retrieval mode avoids a sound device on the server. Audio is
    passed in memory; eSpeak global state must be protected across all apps.
    """
    global _espeak_library, _espeak_rate
    with _tts_lock:
        try:
            if _espeak_library is None:
                import espeakng_loader
                data_path = Path(espeakng_loader.get_data_path())
                parent = str(data_path.parent).encode()
                # eSpeak NG may terminate the process for missing/overlong paths;
                # check first and set espeakINITIALIZE_DONT_EXIT as a safeguard.
                if not (data_path / "phontab").is_file() or len(parent) >= 150:
                    raise VoiceError("eSpeak data path unavailable")
                lib = ctypes.CDLL(espeakng_loader.get_library_path())
                lib.espeak_Initialize.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
                lib.espeak_Initialize.restype = ctypes.c_int
                rate = lib.espeak_Initialize(2, 0, parent, 0x8000)
                if rate <= 0:
                    raise VoiceError("eSpeak initialization failed")
                lib.espeak_SetVoiceByName.argtypes = [ctypes.c_char_p]
                lib.espeak_SetVoiceByName.restype = ctypes.c_int
                lib.espeak_Synth.argtypes = [ctypes.c_char_p, ctypes.c_size_t, ctypes.c_uint, ctypes.c_int,
                                            ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p]
                lib.espeak_Synth.restype = ctypes.c_int
                _espeak_library, _espeak_rate = lib, rate
            lib = _espeak_library
            if lib.espeak_SetVoiceByName(b"fa") != 0:
                raise VoiceError("Persian voice unavailable")
            chunks: list[bytes] = []
            size = 0
            overflow = False
            callback_type = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.POINTER(ctypes.c_short), ctypes.c_int, ctypes.c_void_p)

            @callback_type
            def callback(data, samples, _events):
                nonlocal size, overflow
                if data and samples > 0:
                    size += samples * 2
                    if size > 16 * 1024 * 1024:
                        overflow = True
                        return 1
                    chunks.append(ctypes.string_at(data, samples * 2))
                return 0

            lib.espeak_SetSynthCallback.argtypes = [callback_type]
            lib.espeak_SetSynthCallback(callback)
            encoded = text.encode("utf-8")
            result = lib.espeak_Synth(encoded, len(encoded) + 1, 0, 1, 0, 1, None, None)
            lib.espeak_Synchronize()
            if result != 0 or overflow or not chunks:
                raise VoiceError("Speech synthesis failed")
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(_espeak_rate)
                wav.writeframes(b"".join(chunks))
            return output.getvalue()
        except VoiceError:
            raise
        except Exception as exc:
            log.warning("Local speech synthesis failed (%s)", type(exc).__name__)
            raise VoiceError("Speech synthesis unavailable") from exc
