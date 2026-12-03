"""Track endpoints: catalog listing and embedding-based similarity."""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from ..models import Artist, Track, TrackArtist, TrackFeatures

router = APIRouter(tags=["tracks"])

_CACHE_TTL_S = 600
_CACHE_MAX = 20_000


def _cached_describe(request: Request, ids: list[str]) -> dict[str, dict[str, Any]]:
    """``_describe`` with a per-process TTL cache.

    Track metadata rarely changes. Without the cache, every similarity request pays about
    six round trips to the managed DB (about 220 ms each when measured from the sandbox).
    """
    cache: dict[str, tuple[float, dict[str, Any]]] = getattr(request.app.state, "track_meta_cache", None)
    if cache is None:
        cache = request.app.state.track_meta_cache = {}
    now = time.monotonic()
    out = {tid: hit[1] for tid in ids if (hit := cache.get(tid)) and now - hit[0] < _CACHE_TTL_S}
    missing = [tid for tid in ids if tid not in out]
    if missing:
        with request.app.state.db.session() as s:
            fresh = _describe(s, missing)
        if len(cache) + len(fresh) > _CACHE_MAX:
            cache.clear()
        for tid, desc in fresh.items():
            if desc["title"] is not None:
                cache[tid] = (now, desc)
        out.update(fresh)
    return out


def _tid(track_id: str) -> str:
    return track_id if ":" in track_id else f"saavn:{track_id}"


def _describe(session, ids: list[str]) -> dict[str, dict[str, Any]]:
    """Describe tracks in three fixed queries (no per-row lazy loads, no embedding blobs)."""
    if not ids:
        return {}
    tracks = {r.id: r for r in session.execute(
        select(Track.id, Track.title, Track.language, Track.year).where(Track.id.in_(ids))).all()}
    feats = {r.track_id: r for r in session.execute(
        select(TrackFeatures.track_id, TrackFeatures.bpm, TrackFeatures.key, TrackFeatures.mode)
        .where(TrackFeatures.track_id.in_(ids))).all()}
    credits: dict[str, list[str]] = {}
    rows = session.execute(
        select(TrackArtist.track_id, TrackArtist.role, Artist.name)
        .join(Artist, Artist.id == TrackArtist.artist_id)
        .where(TrackArtist.track_id.in_(ids))
        .order_by(TrackArtist.track_id, TrackArtist.position)
    ).all()
    for track_id, role, name in rows:
        if role in {"primary_artists", "singer", "primary"} and len(credits.setdefault(track_id, [])) < 3:
            credits[track_id].append(name)
    out = {}
    for tid in ids:
        t, f = tracks.get(tid), feats.get(tid)
        out[tid] = {
            "id": tid,
            "title": t.title if t else None,
            "artists": credits.get(tid, []),
            "language": t.language if t else None,
            "year": t.year if t else None,
            "bpm": f.bpm if f else None,
            "key": f"{f.key} {f.mode}" if f and f.key else None,
        }
    return out


@router.get("/api/tracks")
@router.get("/tracks", include_in_schema=False)
async def list_tracks(request: Request, language: str | None = None, analyzed: bool | None = None,
                      limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> dict[str, Any]:
    def _q():
        with request.app.state.db.session() as s:
            q = select(Track.id).order_by(Track.play_count.desc(), Track.id)
            if language:
                q = q.where(Track.language == language.lower())
            if analyzed is not None:
                sub = select(TrackFeatures.track_id).where(TrackFeatures.status == "ok")
                q = q.where(Track.id.in_(sub) if analyzed else Track.id.not_in(sub))
            ids = list(s.scalars(q.limit(limit).offset(offset)).all())
            described = _describe(s, ids)
            return {"items": [described[i] for i in ids], "limit": limit, "offset": offset}

    return await run_in_threadpool(_q)


@router.get("/api/tracks/{track_id}/similar")
@router.get("/tracks/{track_id}/similar", include_in_schema=False)
async def similar(track_id: str, request: Request, k: int = Query(10, ge=1, le=50)) -> dict[str, Any]:
    index = request.app.state.vector_index
    if index is None:
        raise HTTPException(503, "similarity index not built yet")
    tid = _tid(track_id)
    if tid not in index:
        raise HTTPException(404, "track has not been analyzed")
    t0 = time.perf_counter()
    neighbours = index.similar(tid, k=k)
    index_ms = (time.perf_counter() - t0) * 1000

    t1 = time.perf_counter()
    info = await run_in_threadpool(_cached_describe, request, [tid] + [n for n, _ in neighbours])
    metadata_ms = (time.perf_counter() - t1) * 1000
    return {
        "seed": info[tid],
        "model": {"name": index.meta.model_name, "version": index.meta.model_version, "dim": index.meta.dim},
        "results": [{**info[n], "similarity": score} for n, score in neighbours],
        "timing_ms": {"index_query": round(index_ms, 3), "metadata": round(metadata_ms, 1)},
    }
