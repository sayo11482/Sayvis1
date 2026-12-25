"""Download and verify the optional tiny-ava v2 Persian voice models.

The weights are CC BY 4.0; Persian G2P is MIT; the English lexicon includes
CMUdict. See THIRD-PARTY-NOTICES.md. No downloaded code is executed. The
installer refuses to overwrite different existing files and is never run by
SAYVIS automatically. SHA-256 verifies identity, not pronunciation quality.
"""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import shlex
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

BASE = "https://api.github.com/repos/mallahyari/tiny-ava/git/blobs"
# Git blobs are pinned; TTS SHA-256 also matches the upstream model card.
FILES = (
    ("tiny-ava-v2.onnx", 36034045, "ee49d4f51882cd7acbcd28ce7ace570e47897018d03db410b6b883bcc818bed2", "ae801508cd75ae8dae44c186a0c5c0af0f394e77"),
    ("g2p_encoder.onnx", 3459754, "aa22db88525e657f1c1d44ba55ebb1e7e08d8693dcc6a5a22a5c053b518a600f", "4552ee4941dd67ff3e4adb26e5c47787cd947b21"),
    ("g2p_decoder.onnx", 5305604, "8d6635098a78d9c3c6af4fb0d01f7b6a5f3d4396fc10b0e61959b384c237a4bc", "29d7ef2f6c8ca944d9ad655625e1d194a3b757a2"),
    ("lexicon_en.tsv", 3454357, "3fc930345c6b3cabc533981c4b212fa309eec83913fcdbd42919338270d64b06", "7d74d35e416140428fcab093aa37a43b0279548d"),
)


def digest(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            hasher.update(block)
    return hasher.hexdigest()


def install(destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name, size, expected, blob in FILES:
        output = destination / name
        if output.exists():
            if output.is_file() and output.stat().st_size == size and digest(output) == expected:
                print(f"Already verified: {output}")
                continue
            raise ValueError(f"Refusing to overwrite an existing, different file: {output}")
        request = Request(f"{BASE}/{blob}", headers={"Accept": "application/vnd.github.raw+json", "User-Agent": "SAYVIS-tiny-ava-installer/1"})
        print(f"Downloading and verifying {name} ({size:,} bytes)…", flush=True)
        for attempt in range(3):
            temporary = None
            try:
                with urlopen(request, timeout=90) as response, tempfile.NamedTemporaryFile(dir=destination, delete=False) as file:
                    temporary = Path(file.name)
                    hasher, count = hashlib.sha256(), 0
                    while block := response.read(1024 * 1024):
                        count += len(block)
                        if count > size:
                            raise ValueError(f"Unexpected size for {name}")
                        hasher.update(block)
                        file.write(block)
                    if count != size or hasher.hexdigest() != expected:
                        raise ValueError(f"Checksum or size mismatch for {name}")
                # Publish atomically without overwriting a file created by a racer.
                os.link(temporary, output)
                print(f"Verified: {output}")
                break
            except HTTPError as exc:
                if exc.code not in {429, 500, 502, 503, 504} or attempt == 2:
                    raise
                print(f"Temporary HTTP {exc.code}; retrying {name}…", flush=True)
            except (URLError, TimeoutError, ConnectionError):
                if attempt == 2:
                    raise
                print(f"Temporary network failure; retrying {name}…", flush=True)
            finally:
                if temporary:
                    temporary.unlink(missing_ok=True)
            time.sleep(attempt + 1)
    print("Powered by tiny-ava (Mehdi Allahyari / OncillaAI): https://huggingface.co/mehdi-hf/tiny-ava")
    print(f"Configure: export SAYVIS_TINYAVA_MODEL_DIR={shlex.quote(str(destination))}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=Path.home() / ".local/share/sayvis/models/tiny-ava-v2")
    args = parser.parse_args()
    install(args.dest.expanduser())


if __name__ == "__main__":
    main()
