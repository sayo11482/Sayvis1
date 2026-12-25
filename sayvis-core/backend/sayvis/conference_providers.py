"""Explicitly configured, bounded conference participants.

No discovery, provider request, download, or credential read is triggered by
importing this module. Cloud URLs are fixed in code; request bodies and keys
never enter logs. 'Configured' is not a connectivity or quality check.
"""
from dataclasses import dataclass
import http.client
import json
import os
import re
import time
from typing import Any

from .config import Settings

MAX_RESPONSE_BYTES = 2_000_000
MAX_OUTPUT_TOKENS = 384
CLOUD_INPUT_BYTES = 24_000
MODEL_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$")
REMOTE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
# The reviewed OpenMausBot release issues 32-byte base64url paired sessions.
# Arbitrary Bearer values are ignored on loopback by that server and would
# otherwise silently become an all-powerful loopback-owner request.
MAUS_SESSION_PATTERN = re.compile(r"^omb_sess_[A-Za-z0-9_-]{43}$")

# No endpoints, credentials, model IDs, or capability claims come from the UI.
CLOUDS = {
    # Arena's model API is not the hosted Agent Mode session or its tools.
    "arena": {"label": "Arena API · مدل متنی", "key": "ARENA_API_KEY", "model": "SAYVIS_CONFERENCE_ARENA_MODEL", "host": "api.arena.ai", "kind": "chat"},
    "openai": {"label": "ChatGPT / OpenAI", "key": "OPENAI_API_KEY", "model": "SAYVIS_CONFERENCE_OPENAI_MODEL", "host": "api.openai.com", "kind": "responses"},
    "claude": {"label": "Claude / Anthropic", "key": "ANTHROPIC_API_KEY", "model": "SAYVIS_CONFERENCE_CLAUDE_MODEL", "host": "api.anthropic.com", "kind": "anthropic"},
    "grok": {"label": "Grok / xAI", "key": "XAI_API_KEY", "model": "SAYVIS_CONFERENCE_GROK_MODEL", "host": "api.x.ai", "kind": "responses"},
    "gemini": {"label": "Gemini / Google", "key": "GEMINI_API_KEY", "model": "SAYVIS_CONFERENCE_GEMINI_MODEL", "host": "generativelanguage.googleapis.com", "kind": "gemini"},
}


class ProviderError(Exception):
    """A deliberately sanitized error suitable for display to the owner."""


@dataclass(frozen=True)
class ProviderResult:
    text: str
    model: str
    usage: dict[str, Any]
    warning: str = ""


def _safe_secret(value: str) -> bool:
    return bool(value and len(value) <= 2048 and "\r" not in value and "\n" not in value)


def _cloud_config(ident: str, settings: Settings) -> tuple[str, str] | None:
    spec = CLOUDS[ident]
    if settings.demo_header_session or os.environ.get("SAYVIS_CONFERENCE_CLOUD") != "1":
        return None
    key = os.environ.get(spec["key"], "").strip()
    model = os.environ.get(spec["model"], "").strip()
    if not _safe_secret(key) or not MODEL_PATTERN.fullmatch(model):
        return None
    return key, model


def _maus_config(settings: Settings) -> tuple[int, str, str] | None:
    if settings.demo_header_session or os.environ.get("SAYVIS_OPENMAUSBOT_ENABLE") != "1":
        return None
    token = os.environ.get("OPENMAUSBOT_TOKEN", "").strip()
    bot_id = os.environ.get("SAYVIS_OPENMAUSBOT_BOT_ID", "").strip()
    raw_port = os.environ.get("SAYVIS_OPENMAUSBOT_PORT", "").strip()
    if not raw_port.isascii() or not raw_port.isdigit() or len(raw_port) > 5:
        return None
    port = int(raw_port)
    if not 1 <= port <= 65535 or not MAUS_SESSION_PATTERN.fullmatch(token) or not REMOTE_ID_PATTERN.fullmatch(bot_id):
        return None
    return port, token, bot_id


def catalogue(settings: Settings, local_model) -> list[dict]:
    # There is intentionally no network probe here. The only local check is the
    # existing model file/runtime availability. Credentials never leave server.
    local = local_model.status()
    entries = [{
        "id": "local", "label": "مدل محلی SAYVIS", "kind": "local",
        "configured": bool(local.get("available")),
        "model": local.get("model_label", "") if local.get("available") else "",
        "reason": "" if local.get("available") else "local_missing",
        "input_bytes": max(400, min(5000, int(getattr(local_model, "context", 3072)) - 700)),
    }]
    for ident, spec in CLOUDS.items():
        config = _cloud_config(ident, settings)
        entries.append({
            "id": ident, "label": spec["label"], "kind": "cloud",
            "configured": config is not None, "model": config[1] if config else "",
            "reason": "" if config else ("disabled_in_demo" if settings.demo_header_session else "not_configured"),
            # A conservative application cap, not a claim about model context.
            "input_bytes": CLOUD_INPUT_BYTES,
        })
    maus = _maus_config(settings)
    entries.append({
        "id": "openmaus", "label": "OpenMausBot", "kind": "agent",
        "configured": maus is not None, "model": "",
        "reason": "" if maus else ("disabled_in_demo" if settings.demo_header_session else "not_configured"),
        "input_bytes": 12_000,
    })
    return entries


def _read_json_response(response) -> dict:
    raw = response.read(MAX_RESPONSE_BYTES + 1)
    if len(raw) > MAX_RESPONSE_BYTES:
        raise ProviderError("پاسخ سرویس بیش از حد مجاز بود.")
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise ProviderError("پاسخ سرویس قابل پردازش نبود.") from exc
    if not isinstance(data, dict):
        raise ProviderError("ساختار پاسخ سرویس معتبر نبود.")
    return data


def _status_error(status: int) -> ProviderError:
    if status in (401, 403):
        return ProviderError("دسترسی یا اعتبار سرویس تأیید نشد؛ تنظیمات و مجوز حساب را بررسی کنید.")
    if status == 429:
        return ProviderError("محدودیت درخواست یا سهمیهٔ سرویس فعال است؛ هزینه و حساب را بررسی کنید.")
    if 400 <= status < 500:
        return ProviderError(f"سرویس درخواست یا مدل تنظیم‌شده را نپذیرفت (HTTP {status}).")
    return ProviderError(f"ارتباط با سرویس ناموفق بود (HTTP {status}).")


def _https_json(host: str, path: str, headers: dict, payload: dict) -> dict:
    # HTTPSConnection neither follows redirects nor consults proxy variables.
    conn = http.client.HTTPSConnection(host, timeout=75)
    try:
        conn.request("POST", path, body=json.dumps(payload, ensure_ascii=False).encode("utf-8"), headers=headers)
        response = conn.getresponse()
        if response.status < 200 or response.status >= 300:
            raise _status_error(response.status)
        return _read_json_response(response)
    except ProviderError:
        raise
    except (OSError, http.client.HTTPException, ValueError) as exc:
        raise ProviderError("دسترسی شبکه به سرویس برقرار نشد یا زمان پاسخ پایان یافت.") from exc
    finally:
        conn.close()


def _limited_text(text: str) -> tuple[str, bool]:
    text = text.strip()
    return text[:6000], len(text) > 6000


def _usage(data: dict, kind: str) -> dict:
    source = data.get("usageMetadata") if kind == "gemini" else data.get("usage")
    if not isinstance(source, dict):
        return {}
    names = {
        "input_tokens": ("input_tokens", "prompt_tokens", "promptTokenCount"),
        "output_tokens": ("output_tokens", "completion_tokens", "candidatesTokenCount"),
        "total_tokens": ("total_tokens", "totalTokenCount"),
    }
    result = {}
    for public, keys in names.items():
        value = next((source.get(key) for key in keys if isinstance(source.get(key), int) and not isinstance(source.get(key), bool)), None)
        if value is not None and 0 <= value <= 100_000_000:
            result[public] = value
    return result


def cloud_complete(ident: str, settings: Settings, system: str, prompt: str, *, expected_model: str | None = None) -> ProviderResult:
    if ident not in CLOUDS:
        raise ProviderError("سرویس انتخاب‌شده شناخته نشد.")
    config = _cloud_config(ident, settings)
    if not config:
        raise ProviderError("سرویس روی سرور تنظیم یا برای این پیش‌نمایش مجاز نشده است.")
    key, model = config
    if expected_model is not None and expected_model != model:
        raise ProviderError("مدل تنظیم‌شده تغییر کرده است؛ دوباره بازبینی و تأیید کنید.")
    spec = CLOUDS[ident]
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    kind = spec["kind"]
    if kind == "responses":
        headers["Authorization"] = f"Bearer {key}"
        path = "/v1/responses"
        payload = {"model": model, "store": False, "max_output_tokens": MAX_OUTPUT_TOKENS,
                   "input": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]}
    elif kind == "chat":
        headers["Authorization"] = f"Bearer {key}"
        path = "/v1/chat/completions"
        payload = {"model": model, "max_tokens": MAX_OUTPUT_TOKENS,
                   "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]}
    elif kind == "anthropic":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
        path = "/v1/messages"
        payload = {"model": model, "max_tokens": MAX_OUTPUT_TOKENS, "system": system,
                   "messages": [{"role": "user", "content": prompt}]}
    else:
        headers["x-goog-api-key"] = key
        path = f"/v1beta/models/{model}:generateContent"
        payload = {"systemInstruction": {"parts": [{"text": system}]},
                   "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                   "generationConfig": {"maxOutputTokens": MAX_OUTPUT_TOKENS}}
    data = _https_json(spec["host"], path, headers, payload)
    parts: list[str] = []
    truncated = False
    if kind == "responses":
        for item in data.get("output", []):
            if not isinstance(item, dict) or item.get("type") != "message":
                continue
            for part in item.get("content", []):
                if isinstance(part, dict) and part.get("type") in ("output_text", "refusal"):
                    value = part.get("text") if part.get("type") == "output_text" else part.get("refusal")
                    if isinstance(value, str):
                        parts.append(value)
        truncated = data.get("status") == "incomplete"
    elif kind == "chat":
        choices = data.get("choices")
        choice = choices[0] if isinstance(choices, list) and choices and isinstance(choices[0], dict) else {}
        message = choice.get("message") if isinstance(choice.get("message"), dict) else {}
        content = message.get("content")
        if isinstance(content, str):
            parts.append(content)
        elif isinstance(message.get("refusal"), str):
            parts.append(message["refusal"])
        truncated = choice.get("finish_reason") == "length"
    elif kind == "anthropic":
        for item in data.get("content", []):
            if isinstance(item, dict) and item.get("type") == "text" and isinstance(item.get("text"), str):
                parts.append(item["text"])
        truncated = data.get("stop_reason") == "max_tokens"
    else:
        candidates = data.get("candidates", [])
        candidate = candidates[0] if isinstance(candidates, list) and candidates and isinstance(candidates[0], dict) else {}
        content = candidate.get("content") if isinstance(candidate.get("content"), dict) else {}
        for item in content.get("parts", []):
            if isinstance(item, dict) and isinstance(item.get("text"), str) and not item.get("thought"):
                parts.append(item["text"])
        truncated = candidate.get("finishReason") == "MAX_TOKENS"
    text, clipped = _limited_text("\n".join(parts))
    if not text:
        raise ProviderError("سرویس پاسخ متنی قابل نمایش برنگرداند؛ ممکن است محدودیت یا خطای مدل باشد.")
    warning = "پاسخ ممکن است به دلیل سقف خروجی ناقص باشد." if truncated or clipped else ""
    return ProviderResult(text, model, _usage(data, kind), warning)


def _loopback_json(port: int, path: str, token: str = "", payload: dict | None = None) -> dict:
    # Fixed numeric loopback; no request to a browser-provided URL, no proxy,
    # redirects, URL credentials, or token in the query string.
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    method = "GET"
    body = None
    if payload is not None:
        method = "POST"
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        if response.status < 200 or response.status >= 300:
            raise _status_error(response.status)
        return _read_json_response(response)
    except ProviderError:
        raise
    except (OSError, http.client.HTTPException, ValueError) as exc:
        raise ProviderError("سرور محلی OpenMausBot پاسخ نداد.") from exc
    finally:
        conn.close()


def _maus_safe_policy(item: Any) -> bool:
    return (isinstance(item, dict) and item.get("approvalMode") == "ask"
            and item.get("autoApprove") is False and item.get("alwaysAllow") == [])


def _maus_idle(fleet: dict, bot: dict) -> bool:
    """Fail closed on unknown/busy state, including pending tasks and rooms.

    OpenMausBot 0.1.78 omits both bot-level activity fields on a brand-new
    bot. Its task list is explicit even then; accept that one known shape
    only when every task is idle and the visible queue and rooms are idle.
    These snapshots are not atomic with a subsequent send.
    """
    tasks = bot.get("tasks")
    queues = fleet.get("botQueuedMessages")
    groups = fleet.get("groups")
    if not isinstance(tasks, list) or not tasks or not isinstance(queues, dict) or not isinstance(groups, list):
        return False
    if "busy" in bot:
        if bot["busy"] is not False or bot.get("activity") != "idle":
            return False
    elif "activity" in bot:
        return False
    task_ids = set()
    for task in tasks:
        if not isinstance(task, dict):
            return False
        task_id = task.get("threadId")
        if (not isinstance(task_id, str) or not REMOTE_ID_PATTERN.fullmatch(task_id)
                or task_id in task_ids or task.get("busy") is not False or task.get("activity") != "idle"
                or queues.get(task_id, []) != []):
            return False
        task_ids.add(task_id)
    # A room can be in an asynchronous handoff before busyBotId is set.
    # Conservatively reject any active or unrecognizable room, even if it
    # does not appear to include this bot.
    return all(isinstance(group, dict) and group.get("working") is False
               and "busyBotId" in group and group["busyBotId"] in (None, "") for group in groups)


def openmaus_complete(settings: Settings, system: str, prompt: str, *, cancelled=lambda: False, timeout: float = 120) -> ProviderResult:
    """Send one task to an explicitly configured, already-running local bot.

    OpenMausBot is a separate application with its own tools, accounts,
    history, permissions and model billing. SAYVIS does not install or sandbox
    it, grant permissions, auto-approve actions, or follow links from its output.
    """
    config = _maus_config(settings)
    if not config:
        raise ProviderError("OpenMausBot روی سرور تنظیم یا برای این پیش‌نمایش مجاز نشده است.")
    port, token, bot_id = config
    if cancelled():
        raise ProviderError("اجرا پیش از اتصال متوقف شد.")
    # Health avoids sending a token to an obviously unrelated service but is
    # not an authentication handshake; a malicious local process can fake it.
    if _loopback_json(port, "/api/health").get("app") != "openmausbot":
        raise ProviderError("سرویس محلی شناسایی‌شده OpenMausBot نیست.")
    if cancelled():
        raise ProviderError("اجرا پیش از ارسال توکن متوقف شد.")
    # An arbitrary Bearer string can be ignored by OpenMausBot on loopback,
    # where the request would otherwise inherit owner privileges. Require a
    # genuine paired client-only session, not admin or implicit loopback.
    session = _loopback_json(port, "/api/auth/session", token)
    if session.get("kind") != "session" or session.get("via") != "bearer" or session.get("scopes") != ["client"]:
        raise ProviderError("نشست محدود و جفت‌شدهٔ OpenMausBot تأیید نشد؛ توکن client لازم است.")
    fleet = _loopback_json(port, "/api/bots?messages=0", token)
    if not isinstance(fleet.get("bots"), list):
        raise ProviderError("وضعیت ایجنت‌های OpenMausBot قابل تأیید نیست.")
    bot = next((item for item in fleet["bots"] if isinstance(item, dict) and item.get("id") == bot_id), None)
    if not bot:
        raise ProviderError("ایجنت تنظیم‌شده در OpenMausBot پیدا نشد.")
    if not _maus_idle(fleet, bot):
        raise ProviderError("ایجنت OpenMausBot مشغول است یا وضعیت آن مشخص نیست.")
    # Fail closed if its approval policy cannot be confirmed. This does not
    # establish a sandbox; the user must also review the external app itself.
    if not _maus_safe_policy(bot):
        raise ProviderError("برای این ایجنت در OpenMausBot حالت تأیید Ask و نبود مجوز دائمی لازم است.")
    if cancelled():
        raise ProviderError("اجرا پیش از ارسال متوقف شد.")
    created = _loopback_json(port, f"/api/bots/{bot_id}/tasks", token, {"title": "SAYVIS conference"})
    task = created.get("task") if isinstance(created.get("task"), dict) else {}
    task_id = task.get("threadId")
    if not isinstance(task_id, str) or not REMOTE_ID_PATTERN.fullmatch(task_id):
        raise ProviderError("OpenMausBot شناسهٔ معتبر برای گفت‌وگوی جدید برنگرداند.")
    # A fresh task snapshots the bot's approval fields. Check the actual
    # task, not just the bot defaults, and never change its permissions.
    if not _maus_safe_policy(task) or task.get("busy") is not False or task.get("activity") != "idle":
        raise ProviderError("مجوزهای گفت‌وگوی تازه در OpenMausBot به‌طور صریح امنِ حداقلی نبود؛ متنی ارسال نشد.")
    # Re-read immediately before sending, but note that these are not an
    # atomic permission transaction. Ask is not a sandbox; an external owner
    # can still change the agent, and some provider tools can act in Ask mode.
    latest = _loopback_json(port, "/api/bots?messages=0", token)
    if not isinstance(latest.get("bots"), list):
        raise ProviderError("مجوزهای گفت‌وگو پیش از ارسال قابل تأیید نبود؛ متنی ارسال نشد.")
    live_bot = next((item for item in latest["bots"] if isinstance(item, dict) and item.get("id") == bot_id), None)
    live_tasks = live_bot.get("tasks") if isinstance(live_bot, dict) and isinstance(live_bot.get("tasks"), list) else []
    live_task = next((item for item in live_tasks if isinstance(item, dict) and item.get("threadId") == task_id), None)
    if (not isinstance(live_bot, dict) or not _maus_safe_policy(live_bot) or not _maus_idle(latest, live_bot)
            or not _maus_safe_policy(live_task) or live_task.get("busy") is not False
            or live_task.get("activity") != "idle" or live_bot.get("threadId") != task_id):
        raise ProviderError("وضعیت یا مجوز گفت‌وگو تغییر کرده است؛ متنی ارسال نشد.")
    if cancelled():
        raise ProviderError("اجرا پیش از ارسال متوقف شد؛ گفت‌وگوی خالی ممکن است در OpenMausBot مانده باشد.")
    try:
        receipt = _loopback_json(port, f"/api/bots/{bot_id}/messages", token,
                                 {"text": system + "\n\n" + prompt, "threadId": task_id})
    except ProviderError as exc:
        # The connection may have dropped after the remote app accepted it.
        raise ProviderError("دریافت رسید از OpenMausBot ناموفق بود؛ کار ممکن است در آن برنامه ادامه داشته باشد.") from exc
    if receipt.get("queued") is True or receipt.get("steered") is True:
        raise ProviderError("OpenMausBot پیام را در صف یا اجرای دیگری پذیرفت؛ کار ممکن است جداگانه ادامه داشته باشد.")
    if (receipt.get("ok") is not True or receipt.get("threadId") != task_id
            or any(key in receipt and receipt[key] is not False for key in ("queued", "steered"))):
        raise ProviderError("پذیرش پیام در OpenMausBot تأیید نشد؛ کار ممکن است جداگانه ادامه داشته باشد.")
    selection = task.get("modelSelection") if isinstance(task.get("modelSelection"), dict) else {}
    model = selection.get("model") if isinstance(selection.get("model"), str) else "مدل انتخابی OpenMausBot"
    model = model[:120]
    deadline = time.monotonic() + max(1, min(timeout, 120))

    def check_waiting():
        if cancelled():
            raise ProviderError("درخواست توقف ثبت شد؛ کار OpenMausBot ممکن است جداگانه ادامه داشته باشد.")
        if time.monotonic() >= deadline:
            raise ProviderError("زمان انتظار OpenMausBot پایان یافت؛ کار ممکن است در آن برنامه ادامه داشته باشد.")

    def poll(path):
        try:
            return _loopback_json(port, path, token)
        except ProviderError as exc:
            raise ProviderError("خواندن وضعیت OpenMausBot ناموفق بود؛ کار ممکن است در آن برنامه ادامه داشته باشد.") from exc

    while True:
        check_waiting()
        state = poll("/api/bots?messages=0")
        check_waiting()
        if not isinstance(state.get("bots"), list):
            raise ProviderError("وضعیت OpenMausBot مشخص نیست؛ کار ممکن است جداگانه ادامه داشته باشد.")
        live = next((item for item in state["bots"] if isinstance(item, dict) and item.get("id") == bot_id), None)
        if not live:
            raise ProviderError("ایجنت OpenMausBot دیگر در دسترس نیست؛ وضعیت کار را در خود برنامه بررسی کنید.")
        tasks = live.get("tasks") if isinstance(live.get("tasks"), list) else []
        active = next((item for item in tasks if isinstance(item, dict) and item.get("threadId") == task_id), None)
        if active is None:
            raise ProviderError("وضعیت گفت‌وگوی OpenMausBot مشخص نیست؛ آن را در خود برنامه بررسی کنید.")
        if not _maus_safe_policy(active):
            raise ProviderError("مجوز گفت‌وگوی OpenMausBot تغییر کرد؛ کار ممکن است در آن برنامه ادامه داشته باشد.")
        activity = active.get("activity")
        if activity in ("waiting-on-you", "dead", "no-signal"):
            raise ProviderError("OpenMausBot منتظر تأیید یا دچار خطاست؛ وضعیت را در خود برنامه بررسی کنید.")
        if ((activity == "idle" and active.get("busy") is not False)
                or (activity == "working" and active.get("busy") is not True)
                or activity not in ("idle", "working")):
            raise ProviderError("وضعیت گفت‌وگوی OpenMausBot نامشخص است؛ کار ممکن است جداگانه ادامه داشته باشد.")
        page = poll(f"/api/threads/{task_id}/messages?limit=20")
        check_waiting()
        messages = page.get("messages") if isinstance(page.get("messages"), list) else []
        if any(isinstance(m, dict) and isinstance(m.get("card"), dict) and m["card"].get("requestId")
               and not m["card"].get("answered") and not m["card"].get("dismissed") for m in messages):
            raise ProviderError("OpenMausBot منتظر تأیید است؛ هیچ اقدامی به‌طور خودکار تأیید نشد.")
        answers = [m.get("text") for m in messages if isinstance(m, dict) and m.get("role") == "bot"
                   and m.get("kind") == "text" and isinstance(m.get("text"), str) and m["text"].strip()]
        if answers and active.get("busy") is False:
            text, clipped = _limited_text("\n".join(answers))
            return ProviderResult(text, model, {}, "پاسخ برای نمایش کوتاه شد." if clipped else "")
        time.sleep(min(2, max(0, deadline - time.monotonic())))
