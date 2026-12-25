"""Disposable Studio UI server. Fake local model; no real provider transports.

Use only with an empty ``studio-ui-test-*`` directory and synthetic credentials.
The fake response is not an assessment of real model quality or speed.
"""
import json
import os
from pathlib import Path
import sys

import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from sayvis.app import create_app  # noqa: E402
from sayvis.config import Settings  # noqa: E402
import sayvis.conference_providers as providers  # noqa: E402

raw_dir = os.environ.get("SAYVIS_STUDIO_UI_TEST_DIR", "")
token = os.environ.get("SAYVIS_STUDIO_UI_TEST_TOKEN", "")
if not raw_dir or len(token) < 24:
    raise SystemExit("Provide an empty test directory and a long synthetic setup token")
data_dir = Path(raw_dir).resolve()
if not data_dir.name.startswith("studio-ui-test-") or not data_dir.is_dir() or any(data_dir.iterdir()):
    raise SystemExit("Refusing to use a nonempty or non-test data directory")
for key in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY", "ARENA_API_KEY", "OPENMAUSBOT_TOKEN"):
    os.environ.pop(key, None)
os.environ["SAYVIS_CONFERENCE_CLOUD"] = "0"
os.environ["SAYVIS_OPENMAUSBOT_ENABLE"] = "0"


def forbid_network(*_args, **_kwargs):
    raise RuntimeError("Real provider or agent network is forbidden in this disposable test")


providers.http.client.HTTPSConnection = forbid_network
providers._loopback_json = forbid_network
providers._https_json = forbid_network
settings = Settings(database_path=data_dir / "sayvis.sqlite3", setup_token=token, secure_cookie=False,
                    allow_embed=os.environ.get("SAYVIS_STUDIO_TEST_EMBED", "1") == "1",
                    frontend_dir=ROOT / "frontend" / "dist")
app = create_app(settings)
model = app.state.local_model
model.status = lambda: {"available": True, "loaded": True, "model_label": "مدل ساختگی تست",
                        "offline": True, "reason": "", "selected_model_id": "test-coder", "busy": False,
                        "models": [{"id": "test-coder", "label": "مدل ساختگی تست", "description": "",
                                    "selected": True, "loaded": True, "available": True, "reason": ""}]}


class TestReservation:
    model_id = "test-coder"
    label = "مدل ساختگی تست"

    def release(self):
        pass


def fake_complete(_system, prompt):
    data = json.loads(prompt)
    if set(data) != {"file_type", "current_file", "requested_change"}:
        raise ValueError("Unexpected synthetic model context")
    return '```html\n<main><h1>پیشنهاد ساختگی قابل بررسی</h1></main>\n```'


model.reserve_if_idle = lambda: TestReservation()
model.complete = fake_complete

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("SAYVIS_STUDIO_UI_TEST_PORT", "8023")), log_level="warning")
