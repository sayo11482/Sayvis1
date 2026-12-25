"""Pinned model installer tests with fake data; no network requests."""
import hashlib
import importlib.util
import io
from pathlib import Path

import pytest

path = Path(__file__).resolve().parents[1] / "tools" / "install_vosk_fa.py"
spec = importlib.util.spec_from_file_location("sayvis_vosk_installer", path)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


def test_verifies_idempotently_and_refuses_overwrite(tmp_path, monkeypatch):
    body = b"fake model content"
    monkeypatch.setattr(installer, "FILES", (("am/final.mdl", len(body), hashlib.sha256(body).hexdigest(), "blob"),))
    requests = []
    def open_file(request, timeout):
        requests.append(request.full_url)
        return io.BytesIO(body)
    monkeypatch.setattr(installer, "urlopen", open_file)
    installer.install(tmp_path)
    assert (tmp_path / "am/final.mdl").read_bytes() == body
    assert requests == [installer.BASE + "/blob"]
    installer.install(tmp_path)
    assert len(requests) == 1
    (tmp_path / "am/final.mdl").write_bytes(b"different user data")
    with pytest.raises(ValueError, match="Refusing to overwrite"):
        installer.install(tmp_path)
    assert (tmp_path / "am/final.mdl").read_bytes() == b"different user data"


def test_bad_digest_removes_partial_file(tmp_path, monkeypatch):
    monkeypatch.setattr(installer, "FILES", (("am/final.mdl", 4, "0" * 64, "blob"),))
    monkeypatch.setattr(installer, "urlopen", lambda _request, timeout: io.BytesIO(b"oops"))
    with pytest.raises(ValueError, match="Checksum"):
        installer.install(tmp_path)
    assert list((tmp_path / "am").iterdir()) == []
