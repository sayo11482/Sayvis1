#!/usr/bin/env python3
"""Explicitly install the Qwen2.5-Coder-1.5B Q4 GGUF; no code is executed.

The fixed GitHub revision is a third-party split mirror of Qwen's Apache-2.0
model. The complete file is pinned to the original model's size and SHA-256.
A checksum confirms the bytes, not model accuracy or general trustworthiness.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shlex
import tempfile
import time
import urllib.request
from pathlib import Path

REVISION = "1d1685cdfebf50ea2cef53441d99fee56f78ae0b"
FILENAME = "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf"
PART_COUNT = 23
PART_SIZE = 50_331_648
LAST_PART_SIZE = 10_024_512
TOTAL_SIZE = 1_117_320_768
SHA256 = "cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046"
BASE_URL = "https://api.github.com/repos/lucavirtuoso/labs-ai-models/contents/parts/"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    # A fixed, pinned API endpoint should return bytes directly; fail rather
    # than send a request to a different host without the operator's consent.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("Unexpected model-download redirect")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def verified(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size != TOTAL_SIZE:
        return False
    with path.open("rb") as source:
        if source.read(4) != b"GGUF":
            return False
    return sha256(path) == SHA256


def download(destination: Path, opener=None) -> Path:
    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
    final = destination / FILENAME
    if final.exists():
        if not verified(final):
            raise RuntimeError("Existing model has the wrong size or SHA-256; it was not overwritten")
        print("Existing verified model:", final)
        return final
    opener = opener or urllib.request.build_opener(NoRedirect())
    digest = hashlib.sha256()
    # Same filesystem for atomic install. Interrupted or invalid downloads are
    # removed, and never become a seemingly valid final model.
    with tempfile.TemporaryDirectory(prefix=".sayvis-coder-", dir=destination) as temp:
        stage = Path(temp) / "model.part"
        with stage.open("xb") as output:
            for index in range(PART_COUNT):
                size = LAST_PART_SIZE if index == PART_COUNT - 1 else PART_SIZE
                url = f"{BASE_URL}{FILENAME}.part-{index:02d}?ref={REVISION}"
                print(f"Downloading model part {index + 1}/{PART_COUNT}…", flush=True)
                request = urllib.request.Request(url, headers={"Accept": "application/vnd.github.raw+json", "User-Agent": "SAYVIS-model-installer"})
                offset, prior = output.tell(), digest.copy()
                for attempt in range(3):
                    output.seek(offset); output.truncate()
                    digest = prior.copy()
                    try:
                        count = 0
                        with opener.open(request, timeout=60) as response:
                            while chunk := response.read(1024 * 1024):
                                count += len(chunk)
                                if count > size:
                                    raise RuntimeError("Model part exceeded its expected size")
                                output.write(chunk)
                                digest.update(chunk)
                        if count != size:
                            raise RuntimeError("Incomplete model part")
                        break
                    except (OSError, RuntimeError):
                        if attempt == 2:
                            raise
                        time.sleep(1 + attempt)
            output.flush()
        if stage.stat().st_size != TOTAL_SIZE or digest.hexdigest() != SHA256:
            raise RuntimeError("Model size or SHA-256 did not match the pinned upstream file")
        with stage.open("rb") as source:
            if source.read(4) != b"GGUF":
                raise RuntimeError("Downloaded file is not a GGUF")
        os.chmod(stage, 0o600)
        # Never silently overwrite a model another installer created meanwhile.
        try:
            os.link(stage, final)
        except FileExistsError:
            if not verified(final):
                raise RuntimeError("Another unverified model appeared during installation")
        print("Verified model:", final)
    return final


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=Path.home() / ".local/share/sayvis/models")
    args = parser.parse_args()
    destination = args.dest.expanduser().resolve()
    print("Explicit download: about 1.12 GB from a third-party GitHub mirror; no installer scripts run.")
    model = download(destination)
    entry = [{"id": "qwen-coder-1.5b", "label": "Qwen2.5-Coder-1.5B · کدنویسی", "path": str(model),
              "family": "generic", "description": "مدل کوچک تخصصی کد؛ پاسخ فارسی و محاسبات همچنان ممکن است خطا داشته باشند."}]
    print("Add this server configuration alongside the existing SAYVIS_LOCAL_MODEL_PATH:")
    print("export SAYVIS_LOCAL_MODELS=" + shlex.quote(json.dumps(entry, ensure_ascii=False)))
    print("Restart the single-worker server; select the model in voice or team settings.")


if __name__ == "__main__":
    main()
