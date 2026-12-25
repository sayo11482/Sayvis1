#!/usr/bin/env python3
"""Explicitly download two small *demo* models from npm; no package scripts run.

Models are data, installed outside the repository and pinned by SHA-256. The
speech conversion is a third-party redistribution; the checksum guarantees
integrity relative to this script, not provenance or recognition quality.
The tiny Qwen model is a poor Persian assistant; use a stronger compatible GGUF
for real work. An internet connection and npm are required only for this step.
"""
from __future__ import annotations

import argparse
import hashlib
import shlex
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

WHISPER_HASHES = {
    "model.bin": "ca732cb1379efc49417d028465f543d83a39de2c61f3027678de103dc404ce73",
    "config.json": "b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828",
    "tokenizer.json": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
    "vocabulary.json": "5ad28279db5e546349708b9a74736e2c018737ac5a600f1048f1f26c99b85b47",
    "preprocessor_config.json": "9b5cd03a36fbb8a627c64d98a5b5b126ead95a77720723944487311f0110b666",
    "LICENSE": "d3bcdd4a34954f487398006677e4e71358544575ce54bf57987a0d893e330d9e",
}
QWEN_HASH = "ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while block := source.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest()


def fetch(spec: str, directory: Path) -> Path:
    # Fixed package names; never install them or run their scripts.
    result = subprocess.run(["npm", "pack", "--ignore-scripts", "--silent", "--pack-destination", str(directory), spec],
                            check=True, text=True, capture_output=True)
    filename = result.stdout.strip().splitlines()[-1]
    if Path(filename).name != filename:
        raise RuntimeError("Unexpected npm archive path")
    archive = directory / filename
    if not archive.is_file():
        raise RuntimeError("npm did not produce an archive")
    return archive


def stream_member(archive: Path, name: str, target, maximum: int) -> None:
    with tarfile.open(archive, "r:gz") as package:
        member = package.getmember(name)
        if not member.isfile() or member.size > maximum:
            raise RuntimeError(f"Invalid package member: {name}")
        source = package.extractfile(member)
        if source is None:
            raise RuntimeError(f"Missing package member: {name}")
        shutil.copyfileobj(source, target, length=1024 * 1024)


def require_hash(path: Path, expected: str) -> None:
    if not path.is_file() or sha256(path) != expected:
        raise RuntimeError(f"Checksum mismatch: {path.name}")


def install_whisper(destination: Path, work: Path) -> Path:
    final = destination / "whisper-small-int8"
    if final.exists():
        for name, digest in WHISPER_HASHES.items():
            require_hash(final / name, digest)
        print("Existing verified Whisper model:", final)
        return final
    stage = work / "speech-model"
    stage.mkdir(mode=0o700)
    with (stage / "model.bin").open("xb") as model:
        for i in range(4):
            print(f"Downloading Whisper part {i + 1}/4…", flush=True)
            archive = fetch(f"@skillninja/shortmovie-telop-model-p{i}@1.0.0", work)
            if i == 0:
                for name in WHISPER_HASHES:
                    if name == "model.bin":
                        continue
                    with (stage / name).open("xb") as output:
                        stream_member(archive, "package/" + name, output, 8 * 1024 * 1024)
            stream_member(archive, f"package/model.bin.part{i}", model, 100 * 1024 * 1024)
    for name, digest in WHISPER_HASHES.items():
        require_hash(stage / name, digest)
    stage.rename(final)
    print("Verified Whisper model:", final)
    return final


def install_qwen(destination: Path, work: Path) -> Path:
    final = destination / "qwen3-0.6b-q4_k_m.gguf"
    if final.exists():
        require_hash(final, QWEN_HASH)
        print("Existing verified Qwen demo model:", final)
        return final
    stage = work / "qwen.gguf"
    with stage.open("xb") as output:
        for i in range(1, 6):
            print(f"Downloading Qwen part {i}/5…", flush=True)
            archive = fetch(f"tripilot-model-qwen-part-{i}@0.1.0-alpha.1", work)
            stream_member(archive, "package/artifacts/weights.part", output, 100 * 1024 * 1024)
    require_hash(stage, QWEN_HASH)
    stage.rename(final)
    print("Verified Qwen demo model:", final)
    return final


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=Path.home() / ".local/share/sayvis/models")
    parser.add_argument("--only", choices=("whisper", "qwen", "both"), default="both")
    args = parser.parse_args()
    destination = args.dest.expanduser().resolve()
    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
    print("Downloads are ~650 MB. Third-party redistributions; verify licences and provenance before use.")
    with tempfile.TemporaryDirectory(prefix=".sayvis-download-", dir=destination) as temporary:
        work = Path(temporary)
        if args.only in ("whisper", "both"):
            speech = install_whisper(destination, work)
            print(f"export SAYVIS_WHISPER_MODEL_PATH={shlex.quote(str(speech))}")
        if args.only in ("qwen", "both"):
            model = install_qwen(destination, work)
            print(f"export SAYVIS_LOCAL_MODEL_PATH={shlex.quote(str(model))}")
    print("Qwen 0.6B is only a test model and was weak in Persian; see README for alternatives.")


if __name__ == "__main__":
    main()
