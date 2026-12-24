from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Settings:
    db_path: Path = field(default_factory=lambda: Path(os.environ.get("WCC_DB", ROOT / "data" / "book.duckdb")))
    port: int = field(default_factory=lambda: int(os.environ.get("WCC_PORT", "8787")))
    offline: bool = field(default_factory=lambda: os.environ.get("WCC_OFFLINE") == "1")
    web_dir: Path = field(default_factory=lambda: ROOT / "web" / "dist")


settings = Settings()
