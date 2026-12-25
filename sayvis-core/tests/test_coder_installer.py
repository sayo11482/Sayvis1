import hashlib
import importlib.util
import io
from pathlib import Path

import pytest

path = Path(__file__).resolve().parents[1] / "tools" / "install_coder_model.py"
spec = importlib.util.spec_from_file_location("sayvis_coder_installer", path)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


def small_fixture(monkeypatch):
    parts = [b"GGUF1234", b"payload!"]
    monkeypatch.setattr(installer, "PART_COUNT", 2)
    monkeypatch.setattr(installer, "PART_SIZE", len(parts[0]))
    monkeypatch.setattr(installer, "LAST_PART_SIZE", len(parts[1]))
    monkeypatch.setattr(installer, "TOTAL_SIZE", sum(map(len, parts)))
    monkeypatch.setattr(installer, "SHA256", hashlib.sha256(b"".join(parts)).hexdigest())
    monkeypatch.setattr(installer.time, "sleep", lambda _: None)
    return parts


class FakeOpener:
    def __init__(self, parts, fail_once=False):
        self.parts = parts
        self.fail_once = fail_once
        self.calls = []
    def open(self, request, timeout):
        url = request.full_url
        assert url.startswith(installer.BASE_URL) and installer.REVISION in url
        index = int(url.split(".part-")[1].split("?")[0])
        self.calls.append(index)
        if self.fail_once:
            self.fail_once = False
            raise OSError("transient")
        return io.BytesIO(self.parts[index])


def test_installer_streams_retries_and_verifies_without_overwriting(tmp_path, monkeypatch):
    parts = small_fixture(monkeypatch)
    opener = FakeOpener(parts, fail_once=True)
    result = installer.download(tmp_path, opener)
    assert result.read_bytes() == b"".join(parts)
    assert result.stat().st_mode & 0o777 == 0o600
    assert opener.calls == [0, 0, 1]
    assert installer.download(tmp_path, FakeOpener([])) == result  # verified locally, no network
    result.write_bytes(b"GGUFcorrupt")
    with pytest.raises(RuntimeError, match="not overwritten"):
        installer.download(tmp_path, FakeOpener(parts))
    assert result.read_bytes() == b"GGUFcorrupt"


def test_installer_rejects_corruption_and_cleans_staging(tmp_path, monkeypatch):
    parts = small_fixture(monkeypatch)
    with pytest.raises(RuntimeError, match="SHA-256"):
        installer.download(tmp_path, FakeOpener([parts[0], b"CORRUPT!"]))
    assert list(tmp_path.iterdir()) == []
    with pytest.raises(RuntimeError, match="expected size"):
        installer.download(tmp_path, FakeOpener([parts[0] + b"x", parts[1]]))
    assert list(tmp_path.iterdir()) == []
