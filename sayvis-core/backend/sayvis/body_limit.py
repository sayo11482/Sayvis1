"""Bound voice, conference, and studio bodies, including chunked bodies."""
from fastapi.responses import JSONResponse


class VoiceBodyLimitMiddleware:
    def __init__(self, app, limit: int = 300_000):
        self.app = app
        self.limit = limit

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        is_voice = path.startswith("/api/voice/")
        is_conference = path.startswith("/api/conference/")
        is_studio = path.startswith("/api/studio/")
        if (scope["type"] != "http" or not (is_voice or is_conference or is_studio)
                or scope.get("method") not in {"POST", "PUT", "PATCH", "DELETE"}):
            await self.app(scope, receive, send)
            return
        limit = 100_000 if is_conference else self.limit
        too_large = ("قطعهٔ صدا بیش از حد بزرگ است." if is_voice else
                     "درخواست کنفرانس بیش از حد بزرگ است." if is_conference else "درخواست پروژه بیش از حد بزرگ است.")
        lengths = [value for key, value in scope.get("headers", []) if key.lower() == b"content-length"]
        if len(lengths) > 1 or (lengths and (not lengths[0].isdigit() or len(lengths[0]) > 12)):
            await JSONResponse({"detail": "طول درخواست معتبر نیست."}, status_code=400)(scope, receive, send)
            return
        if lengths and int(lengths[0]) > limit:
            await JSONResponse({"detail": too_large}, status_code=413)(scope, receive, send)
            return
        body_buffer = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            if message["type"] != "http.request":
                continue
            chunk = message.get("body", b"")
            if len(body_buffer) + len(chunk) > limit:
                await JSONResponse({"detail": too_large}, status_code=413)(scope, receive, send)
                return
            body_buffer.extend(chunk)
            if not message.get("more_body", False):
                break
        body = bytes(body_buffer)
        delivered = False

        async def replay():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        await self.app(scope, replay, send)
