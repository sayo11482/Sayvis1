"""Runtime configuration; secrets and user data never need to live in the repository."""

from dataclasses import dataclass
from pathlib import Path
import json
import os
import re


@dataclass(frozen=True)
class LocalModelConfig:
    """A server-owned catalogue entry; paths never come from an API request."""
    id: str
    label: str
    path: Path
    family: str = "generic"  # generic chat template, or Qwen3 non-thinking mode
    description: str = ""


def parse_local_models(value: str) -> tuple[LocalModelConfig, ...]:
    if not value.strip():
        return ()
    if len(value) > 32768:
        raise ValueError("SAYVIS_LOCAL_MODELS is too large")
    try:
        items = json.loads(value)
    except json.JSONDecodeError as exc:
        raise ValueError("SAYVIS_LOCAL_MODELS must be a JSON array") from exc
    if not isinstance(items, list) or len(items) > 8:
        raise ValueError("SAYVIS_LOCAL_MODELS must contain at most eight models")
    models = []
    seen = set()
    for item in items:
        if not isinstance(item, dict) or set(item) - {"id", "label", "path", "family", "description"}:
            raise ValueError("Invalid model catalogue entry")
        ident, label, path = item.get("id"), item.get("label"), item.get("path")
        family, description = item.get("family", "generic"), item.get("description", "")
        if not isinstance(ident, str) or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,39}", ident) or ident in seen or ident == "default":
            raise ValueError("Invalid, duplicate, or reserved model ID")
        if not isinstance(label, str) or not label.strip() or len(label) > 100:
            raise ValueError("Invalid model label")
        if not isinstance(path, str) or len(path) > 4096:
            raise ValueError("Invalid local model path")
        model_path = Path(path).expanduser()
        if not model_path.is_absolute() or model_path.suffix.lower() != ".gguf":
            raise ValueError("Model paths must be absolute GGUF paths")
        if family not in ("generic", "qwen3") or not isinstance(description, str) or len(description) > 240:
            raise ValueError("Invalid model family or description")
        seen.add(ident)
        models.append(LocalModelConfig(ident, label.strip(), model_path, family, description.strip()))
    return tuple(models)


@dataclass(frozen=True)
class Settings:
    database_path: Path
    setup_token: str = ""
    secure_cookie: bool = True
    allow_embed: bool = False
    # Unsafe for real data: JS-readable, per-tab bearer token for embedded demos.
    demo_header_session: bool = False
    frontend_dir: Path | None = None
    session_seconds: int = 12 * 60 * 60
    # Optional local GGUF file. No model is downloaded or contacted implicitly.
    local_model_path: Path | None = None
    local_model_label: str = ""
    local_model_context: int = 3072
    local_model_threads: int = 2
    local_model_family: str = "auto"
    local_models: tuple[LocalModelConfig, ...] = ()
    local_model_default: str = ""
    # Pre-downloaded models only; nothing is downloaded at runtime.
    speech_model_path: Path | None = None
    speech_model_threads: int = 2
    # Optional alternative, not an automatic replacement for Whisper.
    vosk_model_path: Path | None = None
    asr_default_engine: str = "whisper"
    piper_model_path: Path | None = None
    piper_fallback_to_espeak: bool = True
    # Optional tiny-ava v2 voice takes precedence over Piper when configured.
    tinyava_model_dir: Path | None = None
    tinyava_default_voice: str = "parisa"
    tinyava_fallback_to_espeak: bool = True

    @classmethod
    def from_env(cls) -> "Settings":
        project = Path(__file__).resolve().parents[2]
        data_dir = Path(os.environ.get("SAYVIS_DATA_DIR", Path.home() / ".local/share/sayvis"))
        return cls(
            database_path=data_dir / "sayvis.sqlite3",
            setup_token=os.environ.get("SAYVIS_SETUP_TOKEN", ""),
            secure_cookie=os.environ.get("SAYVIS_COOKIE_SECURE", "1") == "1",
            allow_embed=os.environ.get("SAYVIS_ALLOW_EMBED", "0") == "1",
            demo_header_session=os.environ.get("SAYVIS_DEMO_HEADER_SESSION", "0") == "1",
            frontend_dir=project / "frontend" / "dist",
            local_model_path=Path(os.environ["SAYVIS_LOCAL_MODEL_PATH"]).expanduser() if os.environ.get("SAYVIS_LOCAL_MODEL_PATH") else None,
            local_model_label=os.environ.get("SAYVIS_LOCAL_MODEL_LABEL", ""),
            local_model_context=max(1024, min(8192, int(os.environ.get("SAYVIS_LOCAL_MODEL_CONTEXT", "3072")))),
            local_model_threads=max(1, min(16, int(os.environ.get("SAYVIS_LOCAL_MODEL_THREADS", "2")))),
            local_model_family=os.environ.get("SAYVIS_LOCAL_MODEL_FAMILY", "auto").strip().lower(),
            local_models=parse_local_models(os.environ.get("SAYVIS_LOCAL_MODELS", "")),
            local_model_default=os.environ.get("SAYVIS_LOCAL_MODEL_DEFAULT", "").strip(),
            speech_model_path=Path(os.environ["SAYVIS_WHISPER_MODEL_PATH"]).expanduser() if os.environ.get("SAYVIS_WHISPER_MODEL_PATH") else None,
            speech_model_threads=max(1, min(16, int(os.environ.get("SAYVIS_WHISPER_THREADS", "2")))),
            vosk_model_path=Path(os.environ["SAYVIS_VOSK_MODEL_PATH"]).expanduser() if os.environ.get("SAYVIS_VOSK_MODEL_PATH") else None,
            asr_default_engine=os.environ.get("SAYVIS_ASR_ENGINE", "whisper").strip().lower(),
            piper_model_path=Path(os.environ["SAYVIS_PIPER_MODEL_PATH"]).expanduser() if os.environ.get("SAYVIS_PIPER_MODEL_PATH") else None,
            piper_fallback_to_espeak=os.environ.get("SAYVIS_PIPER_FALLBACK", "1") == "1",
            tinyava_model_dir=Path(os.environ["SAYVIS_TINYAVA_MODEL_DIR"]).expanduser() if os.environ.get("SAYVIS_TINYAVA_MODEL_DIR") else None,
            tinyava_default_voice=os.environ.get("SAYVIS_TINYAVA_VOICE", "parisa").strip().lower(),
            tinyava_fallback_to_espeak=os.environ.get("SAYVIS_TINYAVA_FALLBACK", "1") == "1",
        )
