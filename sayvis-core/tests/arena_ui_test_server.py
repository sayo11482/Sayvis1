"""Disposable UI-test server with a synthetic Arena response; never for real data.

Requires an empty directory whose name starts with ``arena-ui-test-``. This
server accepts only synthetic test credentials and deliberately replaces every
outbound provider transport. Stop it after running frontend/tests/arena-ui-e2e.mjs.
"""
import os
from pathlib import Path
import sys

import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.config import Settings  # noqa: E402
import sayvis.conference_providers as providers  # noqa: E402

raw_dir = os.environ.get("SAYVIS_ARENA_UI_TEST_DIR", "")
token = os.environ.get("SAYVIS_ARENA_UI_TEST_TOKEN", "")
if not raw_dir or not token or len(token) < 24:
    raise SystemExit("Provide an empty test directory and a long synthetic setup token")
data_dir = Path(raw_dir).resolve()
if not data_dir.name.startswith("arena-ui-test-") or not data_dir.is_dir() or any(data_dir.iterdir()):
    raise SystemExit("Refusing to use a nonempty or non-test data directory")

# Do not inherit any real provider or agent configuration from the operator.
for key in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY", "OPENMAUSBOT_TOKEN"):
    os.environ.pop(key, None)
os.environ.update({
    "SAYVIS_CONFERENCE_CLOUD": "1",
    "SAYVIS_OPENMAUSBOT_ENABLE": "0",
    "ARENA_API_KEY": "synthetic-test-key-not-a-real-credential",
    "SAYVIS_CONFERENCE_ARENA_MODEL": "arena-auto",
})


def forbid_network(*_args, **_kwargs):
    raise RuntimeError("Real provider or agent network is forbidden in this disposable test")


def fake_arena(host, path, _headers, payload):
    if host != "api.arena.ai" or path != "/v1/chat/completions" or payload.get("model") != "arena-auto":
        raise RuntimeError("Unexpected test provider request")
    return {
        "choices": [{"message": {"content": "برنامهٔ ساختگی برای آزمایش مرورگر؛ هیچ کدی اجرا نشده است."}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 17, "completion_tokens": 9, "total_tokens": 26},
    }


providers.http.client.HTTPSConnection = forbid_network
providers._loopback_json = forbid_network
providers._https_json = fake_arena
settings = Settings(database_path=data_dir / "sayvis.sqlite3", setup_token=token, secure_cookie=False,
                    allow_embed=True, frontend_dir=ROOT / "frontend" / "dist")
app = create_app(settings)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("SAYVIS_ARENA_UI_TEST_PORT", "8021")), log_level="warning")
