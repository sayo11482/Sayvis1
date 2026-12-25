"""Disposable team-chat UI server with a synthetic model; never for real data.

The model returns deterministic test markers based on received context. This
exercises UI, HTTP and SQLite, not real inference or answer quality. Provider
transports are blocked, and the directory must be empty and test-prefixed.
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

raw_dir = os.environ.get("SAYVIS_TEAM_UI_TEST_DIR", "")
token = os.environ.get("SAYVIS_TEAM_UI_TEST_TOKEN", "")
if not raw_dir or len(token) < 24:
    raise SystemExit("Provide an empty test directory and a long synthetic setup token")
data_dir = Path(raw_dir).resolve()
if not data_dir.name.startswith("team-ui-test-") or not data_dir.is_dir() or any(data_dir.iterdir()):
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
                    allow_embed=True, frontend_dir=ROOT / "frontend" / "dist")
app = create_app(settings)
model = app.state.local_model
model.status = lambda: {"available": True, "loaded": True, "model_label": "مدل ساختگی تست",
                        "offline": True, "reason": "", "selected_model_id": "synthetic-test", "busy": False,
                        "models": [{"id": "synthetic-test", "label": "مدل ساختگی تست", "description": "",
                                    "selected": True, "loaded": True, "available": True, "reason": ""}]}


class TestReservation:
    model_id = "synthetic-test"
    label = "مدل ساختگی تست"

    def release(self):
        pass


def fake_complete(_system, prompt):
    if "نقش:" not in prompt:
        return "جمع‌بندی ساختگی برای آزمایش؛ هیچ اقدامی انجام نشده است."
    if "رنگ پروژه آبی است" in prompt and "رنگ پروژه چه بود" in prompt:
        return "پاسخ ساختگی: پیام نخست و سؤال پیگیری هر دو به زمینه رسیدند."
    if "رنگ پروژه آبی است" in prompt:
        return "پاسخ ساختگی دور نخست: پیام مالک دریافت شد."
    return "پاسخ ساختگی بدون دادهٔ مورد انتظار."


model.reserve = lambda: TestReservation()
model.reserve_if_idle = lambda: TestReservation()
model.complete = fake_complete

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("SAYVIS_TEAM_UI_TEST_PORT", "8034")), log_level="warning")
