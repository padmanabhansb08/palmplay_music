"""FastAPI entrypoint: catalog proxy, events, health and the PalmPlay frontend."""

from __future__ import annotations

import logging
import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from pydantic import ValidationError
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from .api import catalog, events, tracks
from .config import Settings
from .db import Database
from .ingest import catalog_counts
from .sources.saavn import SaavnAdapter, TTLCache

log = logging.getLogger("tunesort")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")

PAGES = {
    "": "home.html",
    "explore": "explore.html",
    "login": "login.html",
    "signup": "signup.html",
    "premium": "premium.html",
}
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=()",
}


def create_app(settings: Settings | None = None, adapter: SaavnAdapter | None = None) -> FastAPI:
    settings = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.db_ready = False
        try:
            await run_in_threadpool(app.state.db.create_schema)
            app.state.db_ready = True
        except Exception as exc:  # keep serving the player even if the DB is down
            log.error("schema setup failed: %s", type(exc).__name__)
        await run_in_threadpool(_load_index, app)
        yield
        await app.state.adapter.aclose()
        app.state.db.dispose()

    app = FastAPI(title="PalmPlay / TuneSort API", version="1.0.0", lifespan=lifespan,
                  docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.settings = settings
    app.state.db = Database(settings.database_url)
    app.state.adapter = adapter or SaavnAdapter(settings.saavn_base_url, cache=TTLCache(ttl_s=settings.cache_ttl_s))

    @app.exception_handler(ValidationError)
    async def _validation(_: Request, exc: ValidationError) -> JSONResponse:
        return JSONResponse({"detail": exc.errors(include_url=False, include_input=False)}, status_code=422)

    @app.middleware("http")
    async def _headers(request: Request, call_next):
        response: Response = await call_next(request)
        for k, v in SECURITY_HEADERS.items():
            response.headers.setdefault(k, v)
        return response

    app.include_router(catalog.router)
    app.include_router(events.router)
    app.include_router(tracks.router)
    app.state.vector_index = None
    app.state.index_info = {}

    @app.get("/api/health", tags=["health"])
    async def health() -> dict[str, Any]:
        return {"status": "ok", "db_ready": app.state.db_ready,
                "index_loaded": app.state.vector_index is not None}

    @app.get("/api/health/memory", tags=["health"])
    async def health_memory() -> dict[str, Any]:
        return {"rss_mb": _current_rss_mb(), "peak_rss_mb": _rss_mb(), "index": app.state.index_info}

    @app.get("/health/library", tags=["health"])
    @app.get("/api/health/library", tags=["health"], include_in_schema=False)
    async def health_library() -> dict[str, Any]:
        def _q() -> dict[str, Any]:
            with app.state.db.session() as s:
                s.execute(text("SELECT 1"))
                return catalog_counts(s)

        try:
            counts = await run_in_threadpool(_q)
        except Exception as exc:
            raise HTTPException(503, "database unavailable") from exc
        adapter = app.state.adapter
        return {
            "counts": counts,
            "catalog_cache": {"entries": len(adapter.cache), "hits": adapter.cache.hits, "misses": adapter.cache.misses},
            "upstream_calls": adapter.upstream_calls,
            "similarity_index": app.state.index_info,
        }

    _mount_frontend(app, settings.static_dir)
    return app


def _rss_mb() -> float:
    try:
        import resource

        return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)
    except Exception:  # pragma: no cover
        return 0.0


def _current_rss_mb() -> float:
    try:
        with open("/proc/self/statm") as fh:
            pages = int(fh.read().split()[1])
        import os

        return round(pages * os.sysconf("SC_PAGE_SIZE") / 1024 / 1024, 1)
    except Exception:  # pragma: no cover
        return 0.0


def _load_index(app: FastAPI) -> None:
    """Load the hnswlib index file; rebuild it from stored vectors if it is missing."""

    import time

    from .mir.embed import MODEL_VERSION
    from .mir.index import VectorIndex

    index_dir = app.state.settings.index_dir
    before = _current_rss_mb()
    t0 = time.perf_counter()
    source = "file"
    try:
        index = VectorIndex.load(MODEL_VERSION, index_dir)
        if index is None and app.state.db_ready:
            from .mir.analyze import load_vectors

            ids, vecs, name = load_vectors(app.state.db, MODEL_VERSION)
            index = VectorIndex.build(ids, vecs, name, MODEL_VERSION) if ids else None
            source = "database"
    except Exception as exc:
        log.error("index load failed: %s", type(exc).__name__)
        index = None
    app.state.vector_index = index
    file_path = index_dir / f"{MODEL_VERSION}.hnsw"
    app.state.index_info = {
        "loaded": index is not None,
        "source": source if index is not None else None,
        "vectors": index.meta.count if index else 0,
        "dim": index.meta.dim if index else None,
        "model": index.meta.model_name if index else None,
        "file_bytes": file_path.stat().st_size if file_path.is_file() else None,
        "load_ms": int((time.perf_counter() - t0) * 1000),
        "rss_delta_mb": round(_current_rss_mb() - before, 1),
    }


def _file(path: Path, cache: str | None = None, extra: dict[str, str] | None = None) -> FileResponse:
    headers = dict(extra or {})
    if cache:
        headers["Cache-Control"] = cache
    return FileResponse(path, headers=headers)


def _cache_for(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix in {".html", ".js", ".css", ".json", ".webmanifest"}:
        return "no-cache"
    return "public, max-age=86400"


def _mount_frontend(app: FastAPI, static_dir: Path) -> None:
    frontend = static_dir / "pamplay-frontend"

    def safe(base: Path, rel: str) -> Path | None:
        candidate = (base / rel).resolve()
        try:
            candidate.relative_to(base.resolve())
        except ValueError:
            return None
        return candidate if candidate.is_file() else None

    def not_found() -> Response:
        page = static_dir / "404.html"
        if page.is_file():
            return FileResponse(page, status_code=404, headers={"Cache-Control": "no-cache"})
        return JSONResponse({"detail": "Not found"}, status_code=404)

    @app.get("/", include_in_schema=False)
    async def root() -> Response:
        return RedirectResponse("/app", status_code=307)

    @app.get("/manus-routes.json", include_in_schema=False)
    async def manus_routes() -> Response:
        f = safe(static_dir, "manus-routes.json")
        return _file(f, "no-cache") if f else not_found()

    @app.get("/favicon.ico", include_in_schema=False)
    async def favicon() -> Response:
        f = safe(frontend, "assets/gallery/p1.png")
        return _file(f) if f else not_found()

    @app.get("/robots.txt", include_in_schema=False)
    @app.get("/sitemap.xml", include_in_schema=False)
    async def seo_files(request: Request) -> Response:
        f = safe(frontend, request.url.path.lstrip("/"))
        return _file(f, "public, max-age=3600") if f else not_found()

    @app.get("/app", include_in_schema=False)
    @app.get("/app/{rel:path}", include_in_schema=False)
    async def app_pages(rel: str = "") -> Response:
        rel = rel.strip("/")
        if rel in PAGES:
            f = safe(frontend, PAGES[rel])
            return _file(f, "no-cache") if f else not_found()
        f = safe(frontend, rel)
        if f is None:
            return not_found()
        extra = {"Service-Worker-Allowed": "/"} if f.name == "sw.js" else None
        return _file(f, _cache_for(f), extra)

    @app.get("/pamplay-frontend/{rel:path}", include_in_schema=False)
    async def legacy_assets(rel: str) -> Response:
        f = safe(frontend, rel)
        if f is None:
            return not_found()
        extra = {"Service-Worker-Allowed": "/"} if f.name == "sw.js" else None
        return _file(f, _cache_for(f), extra)


app = create_app()
