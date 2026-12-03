"""JioSaavn unofficial API adapter (https://saavn.sumit.co).

Features
--------
* TTL + LRU response cache keyed by path and query parameters.
* Token-bucket throttle plus a concurrency cap, so bursts from the player or
  the ingest job never hammer the upstream.
* Retries with exponential backoff and jitter on network errors, 429 and 5xx.
* Normalization: HTML entities decoded, artists deduplicated by id, ``year``
  used when ``releaseDate`` is null, and the 160 kbps URL chosen for analysis.

``/api/songs/{id}/suggestions`` is intentionally never called (it errors).
"""

from __future__ import annotations

import asyncio
import html
import random
import time
from collections import OrderedDict
from typing import Any
from urllib.parse import urlencode

import httpx

from .base import (
    AlbumRef,
    ArtistCredit,
    PlaylistRecord,
    PlaylistSummary,
    SourceAdapter,
    TrackRecord,
)

ANALYSIS_QUALITY = "160kbps"
ALLOWED_RAW_PREFIXES = (
    "search/songs",
    "search/albums",
    "search/artists",
    "search/playlists",
    "search",
    "songs",
    "albums",
    "artists",
    "playlists",
)
BLOCKED_SUFFIXES = ("/suggestions",)


class UpstreamError(RuntimeError):
    def __init__(self, status: int, message: str = "upstream error") -> None:
        super().__init__(f"{status}: {message}")
        self.status = status


class TTLCache:
    """Small in-process LRU cache with per-entry expiry."""

    def __init__(self, max_entries: int = 2048, ttl_s: float = 900.0) -> None:
        self.max_entries = max_entries
        self.ttl_s = ttl_s
        self._data: OrderedDict[str, tuple[float, Any]] = OrderedDict()
        self.hits = 0
        self.misses = 0

    def get(self, key: str) -> Any | None:
        item = self._data.get(key)
        if item is None:
            self.misses += 1
            return None
        expires, value = item
        if expires < time.monotonic():
            self._data.pop(key, None)
            self.misses += 1
            return None
        self._data.move_to_end(key)
        self.hits += 1
        return value

    def set(self, key: str, value: Any) -> None:
        self._data[key] = (time.monotonic() + self.ttl_s, value)
        self._data.move_to_end(key)
        while len(self._data) > self.max_entries:
            self._data.popitem(last=False)

    def __len__(self) -> int:
        return len(self._data)


class Throttle:
    """Token bucket (rate per second) combined with a concurrency semaphore."""

    def __init__(self, rate_per_s: float = 8.0, burst: int = 16, max_concurrency: int = 6) -> None:
        self.rate = rate_per_s
        self.capacity = float(burst)
        self.tokens = float(burst)
        self.updated = time.monotonic()
        self._lock = asyncio.Lock()
        self.semaphore = asyncio.Semaphore(max_concurrency)

    async def acquire(self) -> None:
        while True:
            async with self._lock:
                now = time.monotonic()
                self.tokens = min(self.capacity, self.tokens + (now - self.updated) * self.rate)
                self.updated = now
                if self.tokens >= 1:
                    self.tokens -= 1
                    return
                wait = (1 - self.tokens) / self.rate
            await asyncio.sleep(wait)


def clean_text(value: Any) -> str | None:
    """Decode HTML entities (possibly double-encoded) and trim whitespace."""

    if value is None:
        return None
    text = str(value)
    for _ in range(3):
        decoded = html.unescape(text)
        if decoded == text:
            break
        text = decoded
    text = text.strip()
    return text or None


def _to_int(value: Any) -> int | None:
    try:
        if value is None or value == "":
            return None
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _pick_image(images: Any) -> str | None:
    if isinstance(images, list) and images:
        best = images[-1]
        return best.get("url") if isinstance(best, dict) else None
    if isinstance(images, str):
        return images
    return None


def pick_stream(download_urls: Any, quality: str = ANALYSIS_QUALITY) -> str | None:
    """Return the URL for ``quality``, else the closest lower, else the highest."""

    if not isinstance(download_urls, list) or not download_urls:
        return None
    by_quality: dict[int, str] = {}
    for entry in download_urls:
        if not isinstance(entry, dict) or not entry.get("url"):
            continue
        kbps = _to_int(str(entry.get("quality", "")).lower().replace("kbps", ""))
        if kbps is not None:
            by_quality[kbps] = entry["url"]
    if not by_quality:
        return None
    target = _to_int(quality.replace("kbps", "")) or 160
    if target in by_quality:
        return by_quality[target]
    lower = [q for q in by_quality if q < target]
    return by_quality[max(lower)] if lower else by_quality[max(by_quality)]


def dedupe_artists(artists_block: Any) -> list[ArtistCredit]:
    """Flatten primary/featured/all credits and dedupe by id (first role wins)."""

    if not isinstance(artists_block, dict):
        return []
    ordered: list[dict[str, Any]] = []
    for key in ("primary", "featured", "all"):
        entries = artists_block.get(key) or []
        if isinstance(entries, list):
            ordered.extend(e for e in entries if isinstance(e, dict))
    seen: dict[str, ArtistCredit] = {}
    for entry in ordered:
        artist_id = str(entry.get("id") or "").strip()
        name = clean_text(entry.get("name"))
        if not artist_id or not name or artist_id in seen:
            continue
        seen[artist_id] = ArtistCredit(
            id=artist_id,
            name=name,
            role=str(entry.get("role") or "primary_artists"),
            image_url=_pick_image(entry.get("image")),
        )
    return list(seen.values())


def normalize_song(raw: dict[str, Any], source: str = "saavn") -> TrackRecord:
    album = raw.get("album") or {}
    year = _to_int(raw.get("year"))
    release_date = clean_text(raw.get("releaseDate"))
    if release_date is None and year is not None:
        release_date = f"{year:04d}"
    if year is None and release_date:
        year = _to_int(release_date[:4])
    language = clean_text(raw.get("language"))
    return TrackRecord(
        source=source,
        source_id=str(raw.get("id")),
        title=clean_text(raw.get("name")) or "Unknown",
        duration_s=_to_int(raw.get("duration")),
        language=language.lower() if language else None,
        year=year,
        release_date=release_date,
        label=clean_text(raw.get("label")),
        play_count=_to_int(raw.get("playCount")),
        explicit=bool(raw.get("explicitContent")),
        album=AlbumRef(
            id=str(album.get("id")) if album.get("id") else None,
            name=clean_text(album.get("name")),
            url=album.get("url"),
        ),
        artists=dedupe_artists(raw.get("artists")),
        image_url=_pick_image(raw.get("image")),
        analysis_stream_url=pick_stream(raw.get("downloadUrl")),
        page_url=raw.get("url"),
    )


def normalize_playlist(raw: dict[str, Any], source: str = "saavn") -> PlaylistRecord:
    language = clean_text(raw.get("language"))
    return PlaylistRecord(
        source=source,
        source_id=str(raw.get("id")),
        name=clean_text(raw.get("name")) or "Untitled",
        description=clean_text(raw.get("description")),
        language=language.lower() if language else None,
        song_count=_to_int(raw.get("songCount")),
        play_count=_to_int(raw.get("playCount")),
        image_url=_pick_image(raw.get("image")),
        tracks=[normalize_song(s, source) for s in (raw.get("songs") or []) if isinstance(s, dict) and s.get("id")],
    )


def _is_allowed_raw_path(path: str) -> bool:
    clean = path.strip("/")
    if any(clean.endswith(sfx.strip("/")) for sfx in BLOCKED_SUFFIXES):
        return False
    return any(clean == p or clean.startswith(p + "/") for p in ALLOWED_RAW_PREFIXES)


class SaavnAdapter(SourceAdapter):
    name = "saavn"

    def __init__(
        self,
        base_url: str = "https://saavn.sumit.co",
        *,
        client: httpx.AsyncClient | None = None,
        cache: TTLCache | None = None,
        throttle: Throttle | None = None,
        max_retries: int = 3,
        backoff_base_s: float = 0.4,
        timeout_s: float = 10.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._client = client or httpx.AsyncClient(
            timeout=timeout_s,
            headers={"User-Agent": "PalmPlay-TuneSort/1.0"},
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        )
        self.cache = cache or TTLCache()
        self.throttle = throttle or Throttle()
        self.max_retries = max_retries
        self.backoff_base_s = backoff_base_s
        self.upstream_calls = 0

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _get(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        params = {k: v for k, v in (params or {}).items() if v is not None and v != ""}
        key = f"{path}?{urlencode(sorted(params.items()))}"
        cached = self.cache.get(key)
        if cached is not None:
            return cached
        url = f"{self.base_url}/api/{path.lstrip('/')}"
        last_exc: Exception | None = None
        for attempt in range(self.max_retries + 1):
            await self.throttle.acquire()
            try:
                async with self.throttle.semaphore:
                    self.upstream_calls += 1
                    response = await self._client.get(url, params=params)
                if response.status_code == 429 or response.status_code >= 500:
                    raise UpstreamError(response.status_code, "retryable upstream status")
                if response.status_code >= 400:
                    raise UpstreamError(response.status_code, response.text[:200])
                payload = response.json()
                if isinstance(payload, dict) and payload.get("success") is not False:
                    self.cache.set(key, payload)
                return payload
            except UpstreamError as exc:
                if exc.status < 500 and exc.status != 429:
                    raise
                last_exc = exc
            except (httpx.TransportError, ValueError) as exc:
                last_exc = exc
            if attempt < self.max_retries:
                delay = self.backoff_base_s * (2**attempt) * (0.75 + random.random() * 0.5)
                await asyncio.sleep(delay)
        if isinstance(last_exc, UpstreamError):
            raise last_exc
        raise UpstreamError(502, f"upstream unreachable: {type(last_exc).__name__}")

    async def raw(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        if not _is_allowed_raw_path(path):
            raise UpstreamError(404, "path not proxied")
        return await self._get(path, params)

    @staticmethod
    def _results(payload: dict[str, Any]) -> list[dict[str, Any]]:
        data = payload.get("data") if isinstance(payload, dict) else None
        if isinstance(data, list):
            return [d for d in data if isinstance(d, dict)]
        if isinstance(data, dict):
            for key in ("results", "songs"):
                if isinstance(data.get(key), list):
                    return [d for d in data[key] if isinstance(d, dict)]
        return []

    async def search_tracks(self, query: str, limit: int = 20, page: int = 0) -> list[TrackRecord]:
        payload = await self._get("search/songs", {"query": query, "limit": limit, "page": page})
        return [normalize_song(s) for s in self._results(payload) if s.get("id")]

    async def get_tracks(self, ids: list[str]) -> list[TrackRecord]:
        out: list[TrackRecord] = []
        for start in range(0, len(ids), 20):
            chunk = ",".join(ids[start : start + 20])
            payload = await self._get("songs", {"ids": chunk})
            out.extend(normalize_song(s) for s in self._results(payload) if s.get("id"))
        return out

    async def search_playlists(self, query: str, limit: int = 20, page: int = 0) -> list[PlaylistSummary]:
        payload = await self._get("search/playlists", {"query": query, "limit": limit, "page": page})
        summaries = []
        for p in self._results(payload):
            if not p.get("id"):
                continue
            language = clean_text(p.get("language"))
            summaries.append(
                PlaylistSummary(
                    source=self.name,
                    source_id=str(p["id"]),
                    name=clean_text(p.get("name")) or "Untitled",
                    language=language.lower() if language else None,
                    song_count=_to_int(p.get("songCount")),
                    image_url=_pick_image(p.get("image")),
                )
            )
        return summaries

    async def get_playlist(self, playlist_id: str, limit: int = 100) -> PlaylistRecord | None:
        payload = await self._get("playlists", {"id": playlist_id, "limit": limit})
        data = payload.get("data") if isinstance(payload, dict) else None
        return normalize_playlist(data) if isinstance(data, dict) and data.get("id") else None

    async def get_album_tracks(self, album_id: str) -> list[TrackRecord]:
        payload = await self._get("albums", {"id": album_id})
        return [normalize_song(s) for s in self._results(payload) if s.get("id")]

    async def get_artist_tracks(self, artist_id: str, page: int = 0) -> list[TrackRecord]:
        payload = await self._get(f"artists/{artist_id}/songs", {"page": page})
        return [normalize_song(s) for s in self._results(payload) if s.get("id")]
