"""Authenticated API for agent profiles, local discussion and a reviewed queue."""

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from .config import Settings
from .database import Database
from .local_ai import LocalModel, LocalModelBusy, LocalModelError, LocalModelNotFound, LocalModelUnavailable, TeamRunner
from .models import AgentCreate, AgentUpdate, KnowledgeCreate, ModelSelection, RoomCreate, TeamDecisionCreate, TeamMessageCreate, TeamRunCreate
from .team_store import TeamConflict, TeamNotFound, TeamStore


def register_team_routes(app: FastAPI, database: Database, settings: Settings, require_session, require_write) -> None:
    store = TeamStore(database)
    model = LocalModel(settings)
    runner = TeamRunner(store, model)
    app.state.team_store = store
    app.state.team_runner = runner
    app.state.local_model = model

    @app.exception_handler(TeamNotFound)
    async def missing(_request: Request, _exc: TeamNotFound):
        return JSONResponse(status_code=404, content={"detail": "مورد درخواستی پیدا نشد."})

    @app.exception_handler(TeamConflict)
    async def conflict(_request: Request, exc: TeamConflict):
        return JSONResponse(status_code=409, content={"detail": str(exc)})

    @app.get("/api/team/status")
    def model_status(_session=Depends(require_session)):
        return runner.model.status()

    @app.get("/api/models")
    def model_catalog(_session=Depends(require_session)):
        return model.status()

    @app.put("/api/models/selected")
    def select_model(payload: ModelSelection, _session=Depends(require_write)):
        try:
            return model.select(payload.model_id)
        except LocalModelNotFound:
            raise HTTPException(404, "مدل انتخاب‌شده در فهرست سرور نیست.")
        except LocalModelBusy:
            raise HTTPException(409, "مدل در حال پاسخ یا اجرای تیم است؛ پس از پایان دوباره تلاش کنید.")
        except LocalModelUnavailable:
            raise HTTPException(503, "فایل یا موتور مدل انتخاب‌شده آماده نیست.")
        except LocalModelError:
            raise HTTPException(503, "آزادسازی مدل قبلی ناموفق بود؛ برای جلوگیری از بارگذاری هم‌زمان، سرور را دوباره راه‌اندازی کنید.")

    @app.get("/api/team/agents")
    def agents(_session=Depends(require_session)):
        return store.agents()

    @app.post("/api/team/agents", status_code=201)
    def create_agent(payload: AgentCreate, _session=Depends(require_write)):
        return store.create_agent(payload.model_dump())

    @app.patch("/api/team/agents/{agent_id}")
    def update_agent(agent_id: str, payload: AgentUpdate, _session=Depends(require_write)):
        try:
            return store.update_agent(agent_id, payload.model_dump(exclude_unset=True))
        except ValueError:
            raise HTTPException(422, "تغییری برای ثبت ارسال نشده است.")

    @app.delete("/api/team/agents/{agent_id}")
    def delete_agent(agent_id: str, _session=Depends(require_write)):
        store.delete_agent(agent_id)
        return {"ok": True}

    @app.get("/api/team/agents/{agent_id}/knowledge")
    def knowledge(agent_id: str, _session=Depends(require_session)):
        return store.knowledge(agent_id)

    @app.post("/api/team/agents/{agent_id}/knowledge", status_code=201)
    def add_knowledge(agent_id: str, payload: KnowledgeCreate, _session=Depends(require_write)):
        return store.add_knowledge(agent_id, payload.content)

    @app.delete("/api/team/agents/{agent_id}/knowledge/{item_id}")
    def delete_knowledge(agent_id: str, item_id: str, _session=Depends(require_write)):
        store.delete_knowledge(agent_id, item_id)
        return {"ok": True}

    @app.get("/api/team/rooms")
    def rooms(_session=Depends(require_session)):
        return store.rooms()

    @app.post("/api/team/rooms", status_code=201)
    def create_room(payload: RoomCreate, _session=Depends(require_write)):
        return store.create_room(payload.title, payload.brief, payload.agent_ids)

    @app.get("/api/team/rooms/{room_id}")
    def room(room_id: str, _session=Depends(require_session)):
        return store.room(room_id)

    @app.delete("/api/team/rooms/{room_id}")
    def delete_room(room_id: str, _session=Depends(require_write)):
        store.delete_room(room_id)
        return {"ok": True}

    @app.post("/api/team/rooms/{room_id}/messages", status_code=201)
    def add_message(room_id: str, payload: TeamMessageCreate, session=Depends(require_write)):
        return store.add_owner_message(room_id, session.owner["display_name"], payload.content)

    @app.post("/api/team/rooms/{room_id}/runs", status_code=202)
    def start_run(room_id: str, payload: TeamRunCreate, _session=Depends(require_write)):
        try:
            reservation = runner.model.reserve()
        except LocalModelUnavailable:
            raise HTTPException(503, "مدل محلی آماده نیست؛ فایل GGUF و بستهٔ llama-cpp-python را تنظیم کنید.")
        try:
            # Reserve before writing the run so selection cannot change between
            # its creation and the worker's first or later inference calls.
            run = store.create_run(room_id, payload.mode, payload.agent_ids)
            try:
                runner.start(run, reservation)
            except Exception:
                raise HTTPException(503, "شروع گفت‌وگوی محلی ناموفق بود.")
            return run
        except Exception:
            reservation.release()
            raise

    @app.post("/api/team/rooms/{room_id}/runs/{run_id}/cancel")
    def cancel_run(room_id: str, run_id: str, _session=Depends(require_write)):
        store.cancel_run(room_id, run_id)
        return {"ok": True}

    @app.post("/api/team/rooms/{room_id}/decision", status_code=201)
    def approve_decision(room_id: str, payload: TeamDecisionCreate, _session=Depends(require_write)):
        return store.approve_decision(room_id, payload.content)
