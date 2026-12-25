"""Web API and static SPA for the independent SAYVIS foundation."""

from dataclasses import dataclass
from pathlib import Path
import hmac
import time
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import Settings
from .body_limit import VoiceBodyLimitMiddleware
from .conference_api import register_conference_routes
from .database import Database
from .models import Credentials, MemoryCreate, MemoryUpdate, MissionCreate, MissionUpdate, Setup
from .security import LoginLimiter, csrf_for_session, new_session_token, password_hash, session_hash, verify_password
from .team_api import register_team_routes
from .voice_api import register_voice_routes
from .web_studio import preview_policy, register_studio_routes

COOKIE = "sayvis_session"


@dataclass(frozen=True)
class Session:
    raw_token: str
    owner: dict


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    database = Database(settings.database_path)
    limiter = LoginLimiter()
    app = FastAPI(title="SAYVIS Core", version="0.1.0", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.database = database
    app.state.settings = settings
    # The safety-header middleware below wraps this, so even 413s have the
    # standard security headers. This also limits bodies without Content-Length.
    app.add_middleware(VoiceBodyLimitMiddleware)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, _exc: RequestValidationError):
        # The default validation response may echo a rejected password or note.
        return JSONResponse(status_code=422, content={"detail": "اطلاعات ورودی معتبر نیست؛ فیلدها را بررسی کنید."})

    @app.middleware("http")
    async def safety_headers(request: Request, call_next):
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            origin = request.headers.get("origin")
            if origin:
                parsed = urlsplit(origin)
                host = request.headers.get("host", "").casefold()
                if (parsed.scheme not in {"http", "https"} or parsed.netloc.casefold() != host
                        or parsed.username or parsed.password or parsed.path not in {"", "/"}):
                    return JSONResponse(status_code=403, content={"detail": "مبدأ درخواست معتبر نیست."})
            # Mutation endpoints only consume JSON; HTML form submissions cannot
            # silently perform a write, including login/setup.
            if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
                return JSONResponse(status_code=415, content={"detail": "درخواست باید از نوع JSON باشد."})
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        # This allows the app's own origin to request microphone access; the
        # browser and, when embedded, the parent iframe must still grant it.
        response.headers["Permissions-Policy"] = "camera=(), microphone=(self), geolocation=()"
        preview_paths = {"/studio-preview/static": "static", "/studio-preview/interactive": "interactive"}
        preview_mode = preview_paths.get(request.url.path)
        if preview_mode:
            # The frame is deliberately opaque-origin and has no access to the
            # application session. This is browser isolation, not a resource or
            # network sandbox; frame navigation is still possible.
            policy = preview_policy(preview_mode, settings.allow_embed)
            response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
            if not settings.allow_embed:
                response.headers["X-Frame-Options"] = "SAMEORIGIN"
            response.headers["Cache-Control"] = "no-store"
        else:
            policy = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'self'"
            if not settings.allow_embed:
                policy += "; frame-ancestors 'none'"
                response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = policy
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def current_session(request: Request) -> Session | None:
        # This explicitly opt-in mode is for non-sensitive embedded demos only.
        # Normal installations use the HttpOnly cookie and ignore this header.
        token = request.headers.get("X-Sayvis-Preview-Session", "") if settings.demo_header_session else request.cookies.get(COOKIE, "")
        if not token or len(token) > 128:
            return None
        owner = database.session(session_hash(token))
        return Session(token, owner) if owner else None

    def require_session(request: Request) -> Session:
        session = current_session(request)
        if not session:
            raise HTTPException(401, "ابتدا وارد حساب مالک شوید.")
        return session

    def require_write(request: Request, session: Session = Depends(require_session)) -> Session:
        supplied = request.headers.get("X-CSRF-Token", "")
        expected = csrf_for_session(session.raw_token)
        if not hmac.compare_digest(supplied.encode("utf-8"), expected.encode("utf-8")):
            raise HTTPException(403, "اعتبار درخواست منقضی شده است؛ صفحه را تازه کنید.")
        return session

    def set_session_cookie(response: Response, token: str) -> None:
        if not settings.demo_header_session:
            response.set_cookie(
                COOKIE, token, max_age=settings.session_seconds, path="/",
                secure=settings.secure_cookie, httponly=True, samesite="strict",
            )

    def public_user(owner: dict) -> dict:
        return {"username": owner["username"], "display_name": owner["display_name"]}

    def result_for(token: str, owner: dict) -> dict:
        result = {"user": public_user(owner), "csrf": csrf_for_session(token), "demo_mode": settings.demo_header_session}
        if settings.demo_header_session:
            result["preview_session"] = token
        return result

    def rate_key(request: Request, action: str) -> str:
        return f"{request.client.host if request.client else 'unknown'}:{action}"

    def require_rate(request: Request, action: str) -> str:
        key = rate_key(request, action)
        if not limiter.allowed(key):
            raise HTTPException(429, "تلاش‌های ناموفق زیاد است؛ کمی بعد دوباره تلاش کنید.")
        return key

    @app.get("/api/health")
    def health():
        return {"status": "ok", "version": "0.1.0", "storage": "sqlite"}

    @app.get("/api/auth/status")
    def auth_status(request: Request):
        session = current_session(request)
        exists = database.owner() is not None
        return {
            "needs_setup": not exists,
            "setup_enabled": not exists and len(settings.setup_token) >= 24,
            "demo_mode": settings.demo_header_session,
            "user": public_user(session.owner) if session else None,
            "csrf": csrf_for_session(session.raw_token) if session else None,
        }

    @app.post("/api/auth/setup", status_code=201)
    def setup(payload: Setup, request: Request, response: Response):
        key = require_rate(request, "setup")
        if database.owner():
            raise HTTPException(409, "حساب مالک قبلاً ساخته شده است.")
        if len(settings.setup_token) < 24:
            raise HTTPException(503, "کلید راه‌اندازی روی سرور تنظیم نشده است.")
        if not hmac.compare_digest(payload.setup_token.encode("utf-8"), settings.setup_token.encode("utf-8")):
            limiter.failed(key)
            raise HTTPException(403, "کلید راه‌اندازی معتبر نیست.")
        salt, digest = password_hash(payload.password)
        token = new_session_token()
        created = database.create_owner(
            payload.username, payload.display_name, salt, digest,
            session_hash(token), int(time.time()) + settings.session_seconds,
        )
        if not created:
            raise HTTPException(409, "حساب مالک قبلاً ساخته شده است.")
        limiter.clear(key)
        set_session_cookie(response, token)
        return result_for(token, {"username": payload.username, "display_name": payload.display_name})

    @app.post("/api/auth/login")
    def login(payload: Credentials, request: Request, response: Response):
        key = require_rate(request, "login")
        owner = database.owner()
        if not owner:
            raise HTTPException(409, "ابتدا راه‌اندازی اولیه را انجام دهید.")
        # Evaluate the password even for an incorrect username to reduce timing leaks.
        password_ok = verify_password(payload.password, owner["password_salt"], owner["password_hash"])
        username_ok = hmac.compare_digest(payload.username.encode("utf-8"), owner["username"].encode("utf-8"))
        if not password_ok or not username_ok:
            limiter.failed(key)
            raise HTTPException(401, "نام کاربری یا گذرواژه درست نیست.")
        token = new_session_token()
        database.create_session(session_hash(token), int(time.time()) + settings.session_seconds)
        limiter.clear(key)
        set_session_cookie(response, token)
        return result_for(token, owner)

    @app.post("/api/auth/logout")
    def logout(response: Response, session: Session = Depends(require_write)):
        database.end_session(session_hash(session.raw_token))
        if not settings.demo_header_session:
            response.delete_cookie(COOKIE, path="/", secure=settings.secure_cookie, httponly=True, samesite="strict")
        return {"ok": True}

    @app.get("/api/missions")
    def missions(_session: Session = Depends(require_session)):
        return database.list_missions()

    @app.post("/api/missions", status_code=201)
    def create_mission(payload: MissionCreate, _session: Session = Depends(require_write)):
        return database.create_mission(payload.title, payload.description, payload.priority)

    @app.patch("/api/missions/{mission_id}")
    def update_mission(mission_id: str, payload: MissionUpdate, _session: Session = Depends(require_write)):
        try:
            item = database.update_mission(mission_id, payload.model_dump(exclude_unset=True))
        except ValueError:
            raise HTTPException(422, "تغییری برای ثبت ارسال نشده است.")
        if not item:
            raise HTTPException(404, "مأموریت پیدا نشد.")
        return item

    @app.delete("/api/missions/{mission_id}")
    def delete_mission(mission_id: str, _session: Session = Depends(require_write)):
        if not database.delete_mission(mission_id):
            raise HTTPException(404, "مأموریت پیدا نشد.")
        return {"ok": True}

    @app.get("/api/memories")
    def memories(_session: Session = Depends(require_session)):
        return database.list_memories()

    @app.post("/api/memories", status_code=201)
    def create_memory(payload: MemoryCreate, _session: Session = Depends(require_write)):
        return database.create_memory(payload.title, payload.content, payload.kind)

    @app.patch("/api/memories/{memory_id}")
    def update_memory(memory_id: str, payload: MemoryUpdate, _session: Session = Depends(require_write)):
        try:
            item = database.update_memory(memory_id, payload.model_dump(exclude_unset=True))
        except ValueError:
            raise HTTPException(422, "تغییری برای ثبت ارسال نشده است.")
        if not item:
            raise HTTPException(404, "مورد حافظه پیدا نشد.")
        return item

    @app.delete("/api/memories/{memory_id}")
    def delete_memory(memory_id: str, _session: Session = Depends(require_write)):
        if not database.delete_memory(memory_id):
            raise HTTPException(404, "مورد حافظه پیدا نشد.")
        return {"ok": True}

    @app.get("/api/activity")
    def activity(_session: Session = Depends(require_session)):
        return database.events()

    register_team_routes(app, database, settings, require_session, require_write)
    register_voice_routes(app, settings, app.state.team_runner.model, require_session, require_write)
    register_conference_routes(app, database, settings, require_session, require_write)
    register_studio_routes(app, database, app.state.team_runner.model, require_session, require_write)

    if settings.frontend_dir and Path(settings.frontend_dir).is_dir():
        # All API paths above win; everything else is the local bundled frontend.
        app.mount("/", StaticFiles(directory=settings.frontend_dir, html=True), name="frontend")

    return app
