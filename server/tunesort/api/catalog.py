"""Player-compatible catalog proxy (``/api/...``) backed by the Saavn adapter.

Responses keep the upstream JSON shape that the PalmPlay frontend already
parses; song results are additionally normalized and ingested in the
background so the recommender pipeline accumulates a catalog as people play.
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from ..ingest import upsert_tracks
from ..sources.saavn import SaavnAdapter, UpstreamError, clean_text, normalize_song

log = logging.getLogger("tunesort.catalog")
router = APIRouter(prefix="/api", tags=["catalog"])

MAX_LIMIT = 50


def _adapter(request: Request) -> SaavnAdapter:
    return request.app.state.adapter


def _song_dicts(payload: dict[str, Any]) -> list[dict[str, Any]]:
    data = payload.get("data") if isinstance(payload, dict) else None
    if isinstance(data, list):
        return [d for d in data if isinstance(d, dict) and d.get("downloadUrl") is not None]
    if isinstance(data, dict):
        for key in ("results", "songs"):
            items = data.get(key)
            if isinstance(items, list):
                return [d for d in items if isinstance(d, dict) and d.get("downloadUrl") is not None]
    return []


URL_KEYS = {"url", "link", "perma_url", "image", "downloadUrl"}


def decode_entities(value: Any, key: str | None = None) -> Any:
    """Return a copy with HTML entities decoded in text fields (URLs untouched)."""

    if isinstance(value, dict):
        return {k: (v if k in URL_KEYS else decode_entities(v, k)) for k, v in value.items()}
    if isinstance(value, list):
        return [decode_entities(v, key) for v in value]
    if isinstance(value, str) and "&" in value:
        return clean_text(value) or value
    return value


def _ingest_payload(request: Request, payload: dict[str, Any]) -> None:
    songs = _song_dicts(payload)
    if not songs:
        return
    try:
        with request.app.state.db.session() as session:
            upsert_tracks(session, [normalize_song(s) for s in songs if s.get("id")])
    except SQLAlchemyError as exc:  # concurrent upserts of the same track are harmless
        log.info("background ingest skipped: %s", type(exc).__name__)


async def _proxy(request: Request, background: BackgroundTasks, path: str, params: dict[str, Any]) -> JSONResponse:
    try:
        payload = await _adapter(request).raw(path, params)
    except UpstreamError as exc:
        status = exc.status if 400 <= exc.status < 600 else 502
        raise HTTPException(status_code=status, detail="Catalog request failed") from exc
    if request.app.state.settings.ingest_on_proxy:
        background.add_task(_ingest_payload, request, payload)
    return JSONResponse(decode_entities(payload), headers={"Cache-Control": "public, max-age=60"})


def _clamp_limit(value: str | None, default: int = 20) -> int:
    try:
        return max(1, min(MAX_LIMIT, int(value or default)))
    except ValueError:
        return default


@router.get("/search/{kind}")
async def search(kind: str, request: Request, background: BackgroundTasks) -> JSONResponse:
    if kind not in {"songs", "albums", "artists", "playlists"}:
        raise HTTPException(404, "Unknown search type")
    q = request.query_params
    query = (q.get("query") or "").strip()
    if not query:
        raise HTTPException(400, "query is required")
    params = {"query": query[:200], "limit": _clamp_limit(q.get("limit")), "page": q.get("page")}
    return await _proxy(request, background, f"search/{kind}", params)


@router.get("/songs")
async def songs(request: Request, background: BackgroundTasks) -> JSONResponse:
    q = request.query_params
    if q.get("ids"):
        ids = ",".join([i.strip() for i in q["ids"].split(",") if i.strip()][:50])
        return await _proxy(request, background, "songs", {"ids": ids})
    if q.get("link"):
        return await _proxy(request, background, "songs", {"link": q["link"]})
    raise HTTPException(400, "ids or link is required")


@router.get("/songs/{song_id}")
async def song_by_id(song_id: str, request: Request, background: BackgroundTasks) -> JSONResponse:
    if song_id.endswith("suggestions"):
        raise HTTPException(404, "Not supported")
    return await _proxy(request, background, "songs", {"ids": song_id})


@router.get("/albums")
async def albums(request: Request, background: BackgroundTasks) -> JSONResponse:
    q = request.query_params
    if not (q.get("id") or q.get("link")):
        raise HTTPException(400, "id or link is required")
    return await _proxy(request, background, "albums", {"id": q.get("id"), "link": q.get("link")})


@router.get("/albums/{album_id}")
async def album_by_id(album_id: str, request: Request, background: BackgroundTasks) -> JSONResponse:
    return await _proxy(request, background, "albums", {"id": album_id})


@router.get("/artists")
async def artists(request: Request, background: BackgroundTasks) -> JSONResponse:
    q = request.query_params
    if not (q.get("id") or q.get("link")):
        raise HTTPException(400, "id or link is required")
    return await _proxy(request, background, "artists", {"id": q.get("id"), "link": q.get("link")})


@router.get("/artists/{artist_id}")
async def artist_by_id(artist_id: str, request: Request, background: BackgroundTasks) -> JSONResponse:
    return await _proxy(request, background, f"artists/{artist_id}", {})


@router.get("/artists/{artist_id}/songs")
async def artist_songs(artist_id: str, request: Request, background: BackgroundTasks) -> JSONResponse:
    q = request.query_params
    return await _proxy(
        request, background, f"artists/{artist_id}/songs",
        {"page": q.get("page"), "sortBy": q.get("sortBy"), "sortOrder": q.get("sortOrder")},
    )


@router.get("/playlists")
async def playlists(request: Request, background: BackgroundTasks) -> JSONResponse:
    q = request.query_params
    if not (q.get("id") or q.get("link")):
        raise HTTPException(400, "id or link is required")
    params = {"id": q.get("id"), "link": q.get("link"), "limit": _clamp_limit(q.get("limit"), 50), "page": q.get("page")}
    return await _proxy(request, background, "playlists", params)
