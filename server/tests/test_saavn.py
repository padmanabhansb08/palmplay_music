from __future__ import annotations

import asyncio

import httpx
import pytest
import respx

from tunesort.sources.saavn import (
    SaavnAdapter,
    Throttle,
    TTLCache,
    UpstreamError,
    clean_text,
    normalize_playlist,
    normalize_song,
    pick_stream,
)

BASE = "https://saavn.test"


def make_adapter(**kw) -> SaavnAdapter:
    return SaavnAdapter(BASE, throttle=Throttle(rate_per_s=1000, burst=1000), backoff_base_s=0.001, **kw)


def test_normalize_song_rules(song):
    rec = normalize_song(song)
    assert rec.title == "Tum Hi Ho & More"
    assert rec.label == 'T-Series "Music"'
    assert rec.language == "hindi"
    assert rec.year == 2013 and rec.release_date == "2013"  # year fallback for null releaseDate
    assert rec.analysis_stream_url == "u160"
    assert [a.id for a in rec.artists] == ["ar1", "ar2"]  # deduped by id, primary role kept
    assert rec.artists[0].role == "primary_artists"
    assert rec.album.name == "Aashiqui 2"
    assert rec.image_url == "l.jpg"


def test_clean_text_double_encoded():
    assert clean_text("Rock &amp;amp; Roll") == "Rock & Roll"
    assert clean_text("   ") is None


def test_pick_stream_fallbacks():
    assert pick_stream([{"quality": "96kbps", "url": "a"}, {"quality": "320kbps", "url": "b"}]) == "a"
    assert pick_stream([{"quality": "320kbps", "url": "b"}]) == "b"
    assert pick_stream([]) is None


def test_normalize_playlist(playlist):
    rec = normalize_playlist(playlist)
    assert rec.name == "Lo-Fi Chill & Study"
    assert rec.description == "Relax & focus with Hindi lo-fi."
    assert len(rec.tracks) == 1 and rec.tracks[0].source_id == "abc123"


def test_ttl_cache_expiry_and_lru():
    cache = TTLCache(max_entries=2, ttl_s=60)
    cache.set("a", 1)
    cache.set("b", 2)
    cache.get("a")
    cache.set("c", 3)  # evicts least recently used "b"
    assert cache.get("b") is None and cache.get("a") == 1
    expired = TTLCache(ttl_s=-1)
    expired.set("x", 1)
    assert expired.get("x") is None


@respx.mock
def test_cache_avoids_second_upstream_call(song):
    route = respx.get(f"{BASE}/api/search/songs").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"results": [song]}})
    )

    async def run():
        a = make_adapter()
        first = await a.search_tracks("tum hi ho", limit=5)
        second = await a.search_tracks("tum hi ho", limit=5)
        await a.aclose()
        return first, second

    first, second = asyncio.run(run())
    assert route.call_count == 1
    assert first[0].source_id == second[0].source_id == "abc123"


@respx.mock
def test_retry_on_5xx_then_success(song):
    route = respx.get(f"{BASE}/api/songs").mock(
        side_effect=[
            httpx.Response(503),
            httpx.ConnectError("boom"),
            httpx.Response(200, json={"success": True, "data": [song]}),
        ]
    )

    async def run():
        a = make_adapter()
        out = await a.get_tracks(["abc123"])
        await a.aclose()
        return out

    out = asyncio.run(run())
    assert route.call_count == 3 and out[0].source_id == "abc123"


@respx.mock
def test_no_retry_on_404():
    route = respx.get(f"{BASE}/api/songs").mock(return_value=httpx.Response(404, json={"success": False}))

    async def run():
        a = make_adapter()
        try:
            await a.get_tracks(["missing"])
        finally:
            await a.aclose()

    with pytest.raises(UpstreamError) as err:
        asyncio.run(run())
    assert err.value.status == 404 and route.call_count == 1


def test_raw_blocks_suggestions_and_unknown_paths():
    async def run(path):
        a = make_adapter()
        try:
            await a.raw(path)
        finally:
            await a.aclose()

    for bad in ("songs/abc/suggestions", "../admin", "users"):
        with pytest.raises(UpstreamError):
            asyncio.run(run(bad))


def test_throttle_limits_rate():
    async def run():
        t = Throttle(rate_per_s=50, burst=1, max_concurrency=2)
        loop = asyncio.get_running_loop()
        start = loop.time()
        for _ in range(6):
            await t.acquire()
        return loop.time() - start

    elapsed = asyncio.run(run())
    assert elapsed >= 0.08  # 5 refills at 50/s
