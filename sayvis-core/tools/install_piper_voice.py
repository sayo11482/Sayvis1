"""Install one optional Persian Piper voice from a pinned public GitHub mirror.

The mirror is third-party. We verify the ONNX SHA-256 and configuration
against rhasspy/piper-voices v1.0.0. Checksums do not establish suitability.
IMPORTANT: the Amir v1.0.0 voice was fine-tuned from the Lessac voice trained
on the CSTR Blizzard 2013 research dataset, despite the Amir dataset being
marked CC0. Its full licensing chain may limit use. Review it before use or
redistribution. Piper itself is GPL-3.0-or-later. No mirror code is executed.
Existing mismatching files are never replaced. Network access is opt-in.
"""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import tempfile
from urllib.request import Request, urlopen

REF = "4ec75062bbd17deee402005842df754f919b2925"
BASE = "https://api.github.com/repos/zahraebrahimmohamadi1402-source/smart-teacher-chatbot/contents"
FILES = (
    ("fa_IR-amir-medium.onnx", 63531379, "fb815380d969ea372b0b21b0de14421f58fe481047e153e69685d079b6e1a9d1"),
    ("fa_IR-amir-medium.onnx.json", 4958, "75f918a3bf0f57a9179abe725af529f2a5c79d6c899e2a84aec76c685d5dfb9a"),
)


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as src:
        for block in iter(lambda: src.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def install(destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name, size, expected in FILES:
        output = destination / name
        if output.exists():
            if output.is_file() and output.stat().st_size == size and digest(output) == expected:
                print(f"Already verified: {output}")
                continue
            raise ValueError(f"Refusing to overwrite an existing, different file: {output}")
        request = Request(f"{BASE}/{name}?ref={REF}", headers={
            "Accept": "application/vnd.github.raw+json", "User-Agent": "SAYVIS-optional-piper-installer/1",
        })
        print(f"Downloading and verifying {name} ({size:,} bytes)…", flush=True)
        temp_path = None
        try:
            with urlopen(request, timeout=90) as response, tempfile.NamedTemporaryFile(dir=destination, delete=False) as temp:
                temp_path = Path(temp.name)
                count = 0
                h = hashlib.sha256()
                while block := response.read(1024 * 1024):
                    count += len(block)
                    if count > size:
                        raise ValueError(f"Unexpected size for {name}")
                    h.update(block)
                    temp.write(block)
                if count != size or h.hexdigest() != expected:
                    raise ValueError(f"Checksum or size mismatch for {name}")
            # Atomic no-overwrite publication, including when another installer
            # races us. Source and target are on the same filesystem.
            os.link(temp_path, output)
            print(f"Verified: {output}")
        finally:
            if temp_path:
                temp_path.unlink(missing_ok=True)
    print(f'Configure SAYVIS_PIPER_MODEL_PATH="{destination / FILES[0][0]}"')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=Path.home() / ".local/share/sayvis/models/piper-amir")
    parser.add_argument("--acknowledge-license", action="store_true", help="I have reviewed the Piper runtime and Amir/Lessac training-chain licences for my use")
    args = parser.parse_args()
    if not args.acknowledge_license:
        parser.error("Review the runtime and voice licensing first; rerun with --acknowledge-license only if appropriate for your use")
    install(args.dest.expanduser())


if __name__ == "__main__":
    main()
