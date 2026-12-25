"""Installer integrity and no-overwrite tests; no network or real model required."""
import hashlib
import importlib.util
import io
from pathlib import Path
import sys

import pytest

path = Path(__file__).resolve().parents[1] / "tools" / "install_piper_voice.py"
spec = importlib.util.spec_from_file_location("sayvis_piper_installer", path)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


def test_license_acknowledgement_is_required(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["install_piper_voice.py"])
    monkeypatch.setattr(installer, "install", lambda _dest: pytest.fail("must not install without acknowledgement"))
    with pytest.raises(SystemExit) as error:
        installer.main()
    assert error.value.code == 2
    assert "acknowledge-license" in capsys.readouterr().err


def test_installer_checks_bytes_is_idempotent_and_refuses_overwrite(tmp_path, monkeypatch):
    body = b"small fake onnx data"
    digest = hashlib.sha256(body).hexdigest()
    monkeypatch.setattr(installer, "FILES", (("fake.onnx", len(body), digest),))
    requests = []
    def open_file(request, timeout):
        requests.append((request.full_url, timeout))
        return io.BytesIO(body)
    monkeypatch.setattr(installer, "urlopen", open_file)
    dest = tmp_path / "models"
    installer.install(dest)
    assert (dest / "fake.onnx").read_bytes() == body
    assert len(requests) == 1 and requests[0][0].startswith(installer.BASE + "/")
    installer.install(dest)
    assert len(requests) == 1
    (dest / "fake.onnx").write_bytes(b"user's different data")
    with pytest.raises(ValueError, match="Refusing to overwrite"):
        installer.install(dest)
    assert (dest / "fake.onnx").read_bytes() == b"user's different data"


def test_installer_removes_partial_file_on_bad_checksum(tmp_path, monkeypatch):
    monkeypatch.setattr(installer, "FILES", (("fake.onnx", 4, "0" * 64),))
    monkeypatch.setattr(installer, "urlopen", lambda _request, timeout: io.BytesIO(b"oops"))
    with pytest.raises(ValueError, match="Checksum or size mismatch"):
        installer.install(tmp_path)
    assert list(tmp_path.iterdir()) == []
