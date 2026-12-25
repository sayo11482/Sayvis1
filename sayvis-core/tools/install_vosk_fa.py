"""Explicitly download a pinned third-party copy of the small Persian Vosk model.

Downloads about 97 MiB of data from a GitHub mirror; no downloaded code is run.
The upstream model is listed as Apache-2.0 by Vosk. Hashes verify consistency
with this mirror, not authoritative provenance or recognition quality. Review
THIRD-PARTY-NOTICES.md before redistribution. Nothing runs automatically.
"""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import shlex
import tempfile
from urllib.request import Request, urlopen

BASE = "https://api.github.com/repos/omid3098/Parspeak/git/blobs"
# Each Git blob is pinned to Parspeak commit 188bdf502aab87852c89c1cff9eb4c82c1dd4234;
# SHA-256 and byte length also pin the exact payload from that mirror.
FILES = (
    ("README", 24, "1f51538baada60b1c7251606e9a585763feb492a60b0b6451452a2e2bb437a7e", "73111dff85a72655da7a51eb462d801d1cad5661"),
    ("am/final.mdl", 15379548, "c58139052502c0d25d4d0776b0af0803b45f238a9a9473de9e7e93ce3e7024ee", "e708bba0484e0643fd97c32e1ba5a035361a9787"),
    ("conf/mfcc.conf", 128, "cdb0d516e5b8886092f1d840c628107703a65b571dc3b16b888a9a3978958b96", "0add4d7a07688edec62d6884590b33b91a9d199f"),
    ("conf/model.conf", 289, "dd7178da0e99fdbe489816c1e9702c3daa28e02accacc2993e0becb7af33b80c", "64bc89e437d54baa89e86afd0ee209ed08656edf"),
    ("graph/Gr.fst", 41476165, "16ab80deb396ad47fd336de13172907b0a49ee6eac55448e991852cf33a42ff5", "f6d45ffcdddfaacc793e9187bbdfdb9c0538eecf"),
    ("graph/HCLr.fst", 33718634, "c71ac432f72e441dd347bd8a60eab5ccf7c7ac5b450820786b7c0782ed93266d", "b7537d97674dc0e44f599ebfb0075de9cfb20108"),
    ("graph/disambig_tid.int", 50, "2da87a4d60dfea8bef8753bd65630715afa27957f62b6d906d594f77fffd7847", "e2432da79eb83c38082b2a8e547708864282e7d3"),
    ("graph/phones/word_boundary.int", 1266, "c5fd3a8dab9153b230bce38e6f74bf5a3f267f12d3d6d851c02baba6e7e2fe21", "9d04e57c3bf39c75fd2d26c3f4a050a0ed033b30"),
    ("ivector/final.dubm", 168048, "f19193771899d47c87468be766e01c26e2f19032cc66232200e3ad8c4b58a5c7", "5f747ab5a8daebd785254327ae3e98fc4d4442c4"),
    ("ivector/final.ie", 9927287, "7aed9910c08888528f0082edd7c075753f396b47a50d24dea240379821beba34", "f82390a33e20da50c754afacafc2aeb1b70b4486"),
    ("ivector/final.ie.id", 33, "9c1d71c94fcf6a087e5388b55c7a969dc237f0d9bbb4c1344e51c9772a3fc36c", "67e58639c35e87843a425c759e4796b9049ee3e8"),
    ("ivector/final.mat", 44975, "40ef340c0379c934b66a328452c8265323ea76055fadaff2dd13f411068d82e4", "ddcd32f5c6b9b7c41ed25cfec9a63a9a1855c7ea"),
    ("ivector/global_cmvn.stats", 1083, "583069988ab98ab0a21b74a62e09202c382335276489bf81216563e416b572e0", "e588f8b405a0279edd7bd8d9f93449b94f39a046"),
    ("ivector/online_cmvn.conf", 95, "a2f3571754b64297cb7efb2e7ca3df61995c5a45fcbb97188f90613552bb2dfe", "7748a4a4dd395ce5cde4c47d968307e8d0fc2ada"),
    ("ivector/splice.conf", 35, "9f0c5f7c82d18eaf25d8bce470efa9f7741f88411fe428774bc0a9bb69a24756", "960cd2e4c23521e5aecdd6627209c79a693073ff"),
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
        output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if output.exists():
            if output.is_file() and output.stat().st_size == size and digest(output) == expected:
                print(f"Already verified: {output}")
                continue
            raise ValueError(f"Refusing to overwrite an existing, different file: {output}")
        request = Request(f"{BASE}/{blob}", headers={"Accept": "application/vnd.github.raw+json", "User-Agent": "SAYVIS-vosk-installer/1"})
        print(f"Downloading and verifying {name} ({size:,} bytes)…", flush=True)
        temporary = None
        try:
            with urlopen(request, timeout=90) as response, tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as file:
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
            os.link(temporary, output)  # Atomic publication without overwriting.
            print(f"Verified: {output}")
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)
    print("Vosk model from a third-party mirror. Compare with the official release and evaluate accuracy independently.")
    print(f"Configure: export SAYVIS_VOSK_MODEL_PATH={shlex.quote(str(destination))}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=Path.home() / ".local/share/sayvis/models/vosk-small-fa-0.42")
    args = parser.parse_args()
    install(args.dest.expanduser())


if __name__ == "__main__":
    main()
