"""Database engine and session factory.

The managed database is MySQL-compatible (TiDB) and closes idle connections
after ~340 s, so the pool recycles connections after 240 s and pings before
use. Without ``DATABASE_URL`` a local SQLite file is used (tests, offline dev).
"""

from __future__ import annotations

import ssl
from collections.abc import Iterator
from contextlib import contextmanager
from urllib.parse import urlsplit, urlunsplit

from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker


def to_sqlalchemy_url(url: str) -> tuple[str, dict]:
    """Translate a ``mysql://`` DSN into a PyMySQL URL plus TLS connect args."""

    parts = urlsplit(url)
    if parts.scheme in {"mysql", "mysql2", "mysql+pymysql"}:
        clean = urlunsplit(("mysql+pymysql", parts.netloc, parts.path, "charset=utf8mb4", ""))
        return clean, {"ssl": ssl.create_default_context()}
    return url, {}


def make_engine(url: str) -> Engine:
    sa_url, connect_args = to_sqlalchemy_url(url)
    if sa_url.startswith("sqlite"):
        return create_engine(sa_url, connect_args={"check_same_thread": False}, future=True)
    return create_engine(
        sa_url,
        connect_args=connect_args,
        pool_size=5,
        max_overflow=5,
        pool_recycle=240,
        pool_pre_ping=True,
        pool_timeout=10,
        future=True,
    )


class Database:
    def __init__(self, url: str) -> None:
        self.engine = make_engine(url)
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, future=True)

    @contextmanager
    def session(self) -> Iterator[Session]:
        session = self.SessionLocal()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def create_schema(self) -> None:
        from .models import Base

        Base.metadata.create_all(self.engine, checkfirst=True)

    def dispose(self) -> None:
        self.engine.dispose()
