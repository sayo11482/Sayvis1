"""Runtime configuration; secrets and user data never need to live in the repository."""

from dataclasses import dataclass
from pathlib import Path
import os


@dataclass(frozen=True)
class Settings:
    database_path: Path
    setup_token: str = ""
    secure_cookie: bool = True
    allow_embed: bool = False
    frontend_dir: Path | None = None
    session_seconds: int = 12 * 60 * 60

    @classmethod
    def from_env(cls) -> "Settings":
        project = Path(__file__).resolve().parents[2]
        data_dir = Path(os.environ.get("SAYVIS_DATA_DIR", Path.home() / ".local/share/sayvis"))
        return cls(
            database_path=data_dir / "sayvis.sqlite3",
            setup_token=os.environ.get("SAYVIS_SETUP_TOKEN", ""),
            secure_cookie=os.environ.get("SAYVIS_COOKIE_SECURE", "1") == "1",
            allow_embed=os.environ.get("SAYVIS_ALLOW_EMBED", "0") == "1",
            frontend_dir=project / "frontend" / "dist",
        )
