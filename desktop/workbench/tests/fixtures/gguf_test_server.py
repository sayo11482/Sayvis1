#!/usr/bin/env python3
"""Optional smoke-test fixture: serve one existing GGUF on loopback only.

Requires llama-cpp-python installed separately. This is NOT a production server
or part of the Windows installer. It provides just the two LM Studio-compatible
or Ollama-compatible routes used by the smoke tests, and never downloads a model.
"""
import argparse
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

from llama_cpp import Llama


class Handler(BaseHTTPRequestHandler):
    server_version = "SAYVIS-GGUF-Test/1"

    def log_message(self, format, *args):
        # Do not log prompts or model responses.
        return

    def reply(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.server.protocol == "ollama" and self.path == "/api/tags":
            return self.reply(200, {"models": [{"name": self.server.model_id}]})
        if self.server.protocol == "lmstudio" and self.path == "/v1/models":
            return self.reply(200, {"data": [{"id": self.server.model_id, "object": "model"}]})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        route = "/api/chat" if self.server.protocol == "ollama" else "/v1/chat/completions"
        if self.path != route:
            return self.reply(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 1 or length > 65536:
                return self.reply(413, {"error": "invalid request size"})
            request = json.loads(self.rfile.read(length))
            if request.get("model") != self.server.model_id or request.get("stream", False):
                return self.reply(400, {"error": "invalid model or stream"})
            messages = request.get("messages")
            if not isinstance(messages, list) or not 1 <= len(messages) <= 4:
                return self.reply(400, {"error": "invalid messages"})
            tokens = (request.get("options") or {}).get("num_predict", 128) if self.server.protocol == "ollama" else request.get("max_tokens", 128)
            max_tokens = max(1, min(1024, int(tokens)))
            result = self.server.model.create_chat_completion(
                messages=messages, max_tokens=max_tokens, temperature=0.2, stream=False
            )
            if self.server.protocol == "ollama":
                choice = result["choices"][0]
                return self.reply(200, {"message": choice["message"], "done_reason": choice.get("finish_reason")})
            self.reply(200, result)
        except (ValueError, TypeError, json.JSONDecodeError):
            self.reply(400, {"error": "invalid request"})
        except Exception:
            self.reply(500, {"error": "local inference failed"})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True, help="Existing GGUF path; no download")
    parser.add_argument("--port", type=int, default=1234)
    parser.add_argument("--protocol", choices=("lmstudio", "ollama"), default="lmstudio")
    parser.add_argument("--model-id", default="gguf-test-model")
    args = parser.parse_args()
    model = Llama(model_path=args.model, n_ctx=4096, n_batch=128, n_threads=4,
                  n_gpu_layers=0, verbose=False)
    server = HTTPServer(("127.0.0.1", args.port), Handler)
    server.model = model
    server.model_id = args.model_id
    server.protocol = args.protocol
    print(f"GGUF {args.protocol} test fixture listening on 127.0.0.1:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        model.close()


if __name__ == "__main__":
    main()
