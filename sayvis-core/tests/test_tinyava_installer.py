"""Installer tests use tiny fake data and make no network request."""
import hashlib
import importlib.util
import io
from pathlib import Path
from urllib.error import HTTPError

import pytest

path = Path(__file__).resolve().parents[1] / "tools" / "install_tiny_ava.py"
spec = importlib.util.spec_from_file_location("sayvis_tinyava_installer", path)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


def test_verifies_idempotently_and_refuses_overwrite(tmp_path, monkeypatch):
    body = b"tiny fake voice data"
    monkeypatch.setattr(installer, "FILES", (("fake.onnx", len(body), hashlib.sha256(body).hexdigest(), "fixed-blob"),))
    requests = []
    def open_file(request, timeout):
        requests.append((request.full_url, timeout))
        return io.BytesIO(body)
    monkeypatch.setattr(installer, "urlopen", open_file)
    installer.install(tmp_path)
    assert (tmp_path / "fake.onnx").read_bytes() == body
    assert len(requests) == 1 and requests[0][0] == installer.BASE + "/fixed-blob"
    installer.install(tmp_path)
    assert len(requests) == 1
    (tmp_path / "fake.onnx").write_bytes(b"different user data")
    with pytest.raises(ValueError, match="Refusing to overwrite"):
        installer.install(tmp_path)
    assert (tmp_path / "fake.onnx").read_bytes() == b"different user data"


def test_retries_temporary_http_error_without_publishing_partial(tmp_path, monkeypatch):
    body = b"voice"
    monkeypatch.setattr(installer, "FILES", (("fake.onnx", len(body), hashlib.sha256(body).hexdigest(), "fixed-blob"),))
    calls = []
    def temporary_failure(request, timeout):
        calls.append(request.full_url)
        if len(calls) == 1:
            raise HTTPError(request.full_url, 502, "temporary", {}, None)
        return io.BytesIO(body)
    monkeypatch.setattr(installer, "urlopen", temporary_failure)
    monkeypatch.setattr(installer.time, "sleep", lambda _seconds: None)
    installer.install(tmp_path)
    assert len(calls) == 2 and (tmp_path / "fake.onnx").read_bytes() == body
    assert [item.name for item in tmp_path.iterdir()] == ["fake.onnx"]


@pytest.mark.parametrize("body", [b"short", b"longer than expected"])
def test_invalid_download_never_publishes_or_leaves_partial(tmp_path, monkeypatch, body):
    monkeypatch.setattr(installer, "FILES", (("fake.onnx", 5, "0" * 64, "fixed-blob"),))
    monkeypatch.setattr(installer, "urlopen", lambda _request, timeout: io.BytesIO(body))
    with pytest.raises(ValueError):
        installer.install(tmp_path)
    assert list(tmp_path.iterdir()) == []
