"""Test real HTTP/1.1 chunked voice body limits against a disposable local server.

SAYVIS_TEST_BASE_URL must be an http://127.0.0.1 or localhost URL. No account,
credentials or model inference are needed; the oversized body is rejected before
JSON parsing and the below-limit unauthenticated request must reach auth.
"""
import http.client
import os
from urllib.parse import urlsplit

url = urlsplit(os.environ["SAYVIS_TEST_BASE_URL"])
if url.scheme != "http" or url.hostname not in {"localhost", "127.0.0.1"} or not url.port:
    raise ValueError("Use a disposable loopback HTTP server with an explicit port")


def send(size):
    prefix, suffix = b'{"audio_base64":"', b'"}'
    body = prefix + b"A" * (size - len(prefix) - len(suffix)) + suffix
    assert len(body) == size
    connection = http.client.HTTPConnection(url.hostname, url.port, timeout=15)
    try:
        connection.request("POST", "/api/voice/transcribe",
                           body=(body[i:i + 16_000] for i in range(0, len(body), 16_000)),
                           headers={"Content-Type": "application/json", "Connection": "close"},
                           encode_chunked=True)
        response = connection.getresponse()
        content = response.read()
        return response.status, dict(response.getheaders()), content
    finally:
        connection.close()


status, headers, _ = send(300_000)
assert status == 401, f"body at limit should reach authentication, got {status}"
assert headers.get("x-content-type-options") == "nosniff"
status, headers, data = send(300_001)
assert status == 413, f"body over limit should be rejected, got {status}: {data[:200]!r}"
assert headers.get("x-content-type-options") == "nosniff"
assert headers.get("cache-control") == "no-store"
print("PASS: real HTTP chunked body at limit reaches auth; one byte over limit returns 413 with security headers")
