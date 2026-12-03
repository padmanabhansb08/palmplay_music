"""Runtime settings, read from environment variables only (no secrets in code)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


def _bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    database_url: str
    saavn_base_url: str
    static_dir: Path
    ingest_on_proxy: bool
    cache_ttl_s: float
    seed: int
    index_dir: Path = REPO_ROOT / "server" / "data" / "index"

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            database_url=os.environ.get("DATABASE_URL", "").strip()
            or f"sqlite:///{REPO_ROOT / 'server' / 'tunesort-dev.db'}",
            saavn_base_url=os.environ.get("SAAVN_BASE_URL", "https://saavn.sumit.co").rstrip("/"),
            static_dir=Path(os.environ.get("STATIC_DIR", str(REPO_ROOT / "dist"))),
            ingest_on_proxy=_bool("INGEST_ON_PROXY", True),
            cache_ttl_s=float(os.environ.get("CATALOG_CACHE_TTL_S", "900")),
            seed=int(os.environ.get("TUNESORT_SEED", "42")),
            index_dir=Path(os.environ.get("TUNESORT_INDEX_DIR", str(REPO_ROOT / "server" / "data" / "index"))),
        )
