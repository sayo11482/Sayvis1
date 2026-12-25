"""Test the optional adapter against a disposable, real OpenMausBot server.

Set SAYVIS_TEST_MAUS_CLI to cli.js from the independently obtained npm package
openmausbot 0.1.78, and SAYVIS_TEST_NODE24 to a Node 24+ executable. Nothing is
downloaded by this test. It creates a temporary private home, bot and paired
client session; the model is a synthetic HTTP server on loopback, not a real
model, device, external provider, or test of computer-use permissions.

Run only packages you independently trust. The spawned third-party server is
not sandboxed by this script, although its inherited environment is cleared.
Never point this test at a real owner's workspace or credentials.
"""
import http.client
import http.server
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from sayvis.config import Settings  # noqa: E402
from sayvis.conference_providers import ProviderError, openmaus_complete  # noqa: E402


class MockModel(http.server.BaseHTTPRequestHandler):
    calls: list[tuple[str, str]] = []

    def log_message(self, *_args):
        pass

    def answer(self, status, body, content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.calls.append(("GET", self.path))
        if self.path != "/v1/models":
            return self.answer(404, b"{}")
        self.answer(200, json.dumps({"data": [{"id": "local-mock"}]}).encode())

    def do_POST(self):
        self.calls.append(("POST", self.path))
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        if self.path != "/v1/chat/completions" or body.get("model") != "local-mock":
            return self.answer(404, b"{}")
        if body.get("stream"):
            chunk = {"choices": [{"index": 0, "delta": {"content": "SYNTHETIC_MAUS_REPLY"}, "finish_reason": None}]}
            data = ("data: " + json.dumps(chunk) + "\n\ndata: [DONE]\n\n").encode()
            return self.answer(200, data, "text/event-stream")
        self.answer(200, json.dumps({"choices": [{"message": {"content": "SYNTHETIC_MAUS_REPLY"}}]}).encode())


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request(port, path, method="GET", payload=None, token=None):
    headers = {"Accept": "application/json"}
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
    try:
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        content = response.read()
        if not 200 <= response.status < 300:
            raise RuntimeError(f"{method} {path}: HTTP {response.status}")
        return json.loads(content)
    finally:
        connection.close()


def main():
    cli = Path(os.environ["SAYVIS_TEST_MAUS_CLI"]).resolve(strict=True)
    node = Path(os.environ["SAYVIS_TEST_NODE24"]).resolve(strict=True)
    package = json.loads((cli.parent / "package.json").read_text())
    assert package.get("name") == "openmausbot" and package.get("version") == "0.1.78"
    version = subprocess.check_output([str(node), "--version"], text=True).strip()
    assert version.startswith("v") and int(version[1:].split(".")[0]) >= 24

    model = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockModel)
    model_thread = threading.Thread(target=model.serve_forever, daemon=True)
    model_thread.start()
    try:
        with tempfile.TemporaryDirectory(prefix="sayvis-maus-test-") as folder:
            root = Path(folder)
            home, work = root / "home", root / "work"
            home.mkdir(mode=0o700)
            work.mkdir(mode=0o700)
            config = {
                "instances": {"fake": {"driver": "openai-compat", "displayName": "Local test only", "config": {
                    "url": f"http://127.0.0.1:{model.server_port}/v1", "key": "synthetic-not-a-secret",
                    "model": "local-mock", "provider": ""}}},
                "defaultModelSelection": {"instanceId": "fake", "model": "local-mock"},
            }
            config_path = work / "config.json"
            config_path.write_text(json.dumps(config))
            config_path.chmod(0o600)
            port = free_port()
            webhook_port = free_port()
            while webhook_port == port:
                webhook_port = free_port()
            # Do not inherit any real credentials, proxy, remote endpoint, or
            # existing HOME. This does not constitute a network sandbox.
            env = {"HOME": str(home), "PATH": f"{node.parent}:/usr/bin:/bin", "LANG": "C.UTF-8",
                   "NO_COLOR": "1", "OMB_WEBHOOK_PORT": str(webhook_port)}
            log_path = root / "server.log"
            with log_path.open("wb") as log:
                process = subprocess.Popen(
                    [str(node), str(cli), "serve", "--port", str(port), "--data-dir", str(work), "--no-pair", "--local"],
                    cwd=home, env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
                )
                try:
                    deadline = time.monotonic() + 30
                    while True:
                        if process.poll() is not None:
                            raise RuntimeError("Disposable OpenMausBot server exited during startup")
                        try:
                            health = request(port, "/api/health")
                            # On a trusted loopback request this version returns
                            # its PID; ensure it is our child, not a pre-existing server.
                            if health.get("app") == "openmausbot" and os.getpgid(health["pid"]) == process.pid:
                                break
                        except (KeyError, OSError, RuntimeError, ValueError):
                            pass
                        if time.monotonic() >= deadline:
                            raise RuntimeError("Disposable OpenMausBot server did not start")
                        time.sleep(0.1)

                    bot = request(port, "/api/bots?messages=0")["bots"][0]
                    bot_id = bot["id"]
                    assert "busy" not in bot  # the real fresh-bot wire shape
                    patched = request(port, f"/api/bots/{bot_id}", "PATCH", {
                        "approvalMode": "ask", "alwaysAllow": [], "composio": False, "browser": False,
                        "computer": "off", "mcpServers": [],
                        "modelSelection": {"instanceId": "fake", "model": "local-mock"},
                    })["bot"]
                    assert patched["approvalMode"] == "ask" and patched["autoApprove"] is False
                    assert patched["alwaysAllow"] == []
                    assert patched["composio"] is False and patched["browser"] is False
                    assert patched["computer"] == "off" and patched["mcpServers"] == []

                    pairing = request(port, "/api/auth/pairing", "POST", {"scopes": ["client"], "label": "synthetic test"})
                    issued = request(port, "/api/auth/pair", "POST", {"code": pairing["code"], "label": "synthetic test"})
                    token = issued["token"]  # ephemeral; never print it
                    session = request(port, "/api/auth/session", token=token)
                    assert (session["kind"], session["via"], session["scopes"]) == ("session", "bearer", ["client"])
                    # This upstream version ignores an arbitrary bearer on
                    # loopback and treats it as the owner: do not rely on it.
                    assert request(port, "/api/auth/session", token="not-a-session")["kind"] == "loopback"

                    os.environ.update({"SAYVIS_OPENMAUSBOT_ENABLE": "1", "SAYVIS_OPENMAUSBOT_PORT": str(port),
                                       "SAYVIS_OPENMAUSBOT_BOT_ID": bot_id, "OPENMAUSBOT_TOKEN": token})
                    settings = Settings(database_path=work / "unused-sayvis.db")
                    result = openmaus_complete(settings, "synthetic system", "synthetic prompt", timeout=20)
                    assert result.text == "SYNTHETIC_MAUS_REPLY" and result.model == "local-mock"
                    after = request(port, "/api/bots?messages=0", token=token)["bots"][0]
                    assert after.get("busy") is False and after.get("activity") == "idle"
                    room = request(port, "/api/groups", "POST", {"name": "Synthetic room", "memberIds": [bot_id]}, token)["group"]
                    assert room["working"] is False and room["busyBotId"] is None
                    # Also exercise the post-turn bot shape with a real idle room.
                    again = openmaus_complete(settings, "synthetic system", "second synthetic prompt", timeout=20)
                    assert again.text == "SYNTHETIC_MAUS_REPLY" and again.model == "local-mock"
                    sends = MockModel.calls.count(("POST", "/v1/chat/completions"))
                    assert sends == 2

                    request(port, "/api/auth/logout", "POST", {}, token)
                    try:
                        openmaus_complete(settings, "synthetic system", "synthetic prompt", timeout=5)
                    except ProviderError:
                        pass
                    else:
                        raise AssertionError("Revoked OpenMausBot session was accepted")
                    assert MockModel.calls.count(("POST", "/v1/chat/completions")) == sends
                    print("PASS: real OpenMausBot 0.1.78, client-only session, fresh bot and revoked-session rejection")
                    print("Synthetic loopback model only; Android and phone control were not tested.")
                finally:
                    try:
                        os.killpg(process.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                    try:
                        process.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait(timeout=5)
    finally:
        model.shutdown()
        model.server_close()
        model_thread.join(timeout=5)


if __name__ == "__main__":
    main()
