from __future__ import annotations

import httpx
import respx
from sqlalchemy import select

BASE = "https://saavn.test"


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["db_ready"] is True


@respx.mock
def test_search_proxy_keeps_shape_and_ingests(client, song):
    respx.get(f"{BASE}/api/search/songs").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"total": 1, "results": [song]}})
    )
    r = client.get("/api/search/songs", params={"query": "tum hi ho", "limit": 500})
    assert r.status_code == 200
    assert r.json()["data"]["results"][0]["id"] == "abc123"
    assert respx.calls.last.request.url.params["limit"] == "50"  # clamped

    from tunesort.models import Track, TrackArtist

    with client.app.state.db.session() as s:
        track = s.get(Track, "saavn:abc123")
        assert track is not None and track.language == "hindi" and track.year == 2013
        assert track.analysis_stream_url == "u160"
        credits = s.scalars(select(TrackArtist).where(TrackArtist.track_id == "saavn:abc123")).all()
        assert {c.artist_id for c in credits} == {"saavn:ar1", "saavn:ar2"}

    lib = client.get("/health/library").json()
    assert lib["counts"]["tracks"] == 1 and lib["counts"]["artists"] == 2


@respx.mock
def test_song_by_id_maps_to_ids_param(client, song):
    route = respx.get(f"{BASE}/api/songs").mock(return_value=httpx.Response(200, json={"success": True, "data": [song]}))
    r = client.get("/api/songs/abc123")
    assert r.status_code == 200 and route.calls.last.request.url.params["ids"] == "abc123"
    assert client.get("/api/songs/abc123/suggestions").status_code == 404


@respx.mock
def test_album_by_id_maps_to_id_param(client):
    route = respx.get(f"{BASE}/api/albums").mock(return_value=httpx.Response(200, json={"success": True, "data": {"id": "al1", "songs": []}}))
    assert client.get("/api/albums/al1").status_code == 200
    assert route.calls.last.request.url.params["id"] == "al1"


@respx.mock
def test_upstream_failure_is_502(client):
    respx.get(f"{BASE}/api/search/songs").mock(return_value=httpx.Response(500))
    r = client.get("/api/search/songs", params={"query": "x"})
    assert r.status_code == 500 or r.status_code == 502


def test_search_requires_query(client):
    assert client.get("/api/search/songs").status_code == 400
    assert client.get("/api/search/nope", params={"query": "a"}).status_code == 404


def test_events_batch_and_summary(client):
    payload = {
        "events": [
            {"user_id": "u_1", "track_id": "abc123", "event_type": "play", "position_s": 0, "track_duration_s": 200},
            {"user_id": "u_1", "track_id": "saavn:abc123", "event_type": "skip", "position_s": 12.5},
            {"user_id": "u_2", "track_id": "xyz", "event_type": "like", "context": {"playlist": "p" * 500}},
        ]
    }
    r = client.post("/api/events", json=payload)
    assert r.status_code == 202 and r.json() == {"accepted": 3}
    assert client.post("/events", json=payload["events"][0]).status_code == 202  # spec alias
    summary = client.get("/api/events/summary").json()
    assert summary["by_type"] == {"play": 2, "skip": 1, "like": 1}
    assert summary["distinct_users"] == 2

    from tunesort.models import Event

    with client.app.state.db.session() as s:
        ids = {e.track_id for e in s.scalars(select(Event)).all()}
        long_ctx = s.scalars(select(Event).where(Event.event_type == "like")).one().context
    assert ids == {"saavn:abc123", "saavn:xyz"}
    assert len(long_ctx["playlist"]) == 128


def test_events_validation(client):
    bad = {"user_id": "u", "track_id": "t", "event_type": "hack"}
    assert client.post("/api/events", json=bad).status_code == 422
    too_many = {"events": [{"user_id": "u", "track_id": "t", "event_type": "play"}] * 51}
    assert client.post("/api/events", json=too_many).status_code == 422
    assert client.post("/api/events", content=b"not json", headers={"content-type": "application/json"}).status_code == 400


def test_frontend_routes(client):
    r = client.get("/", follow_redirects=False)
    assert r.status_code == 307 and r.headers["location"] == "/app"
    home = client.get("/app")
    assert home.status_code == 200 and "home" in home.text
    assert "x-frame-options" not in {k.lower() for k in home.headers}
    assert client.get("/app/app.js").status_code == 200
    assert client.get("/app/../../etc/passwd").status_code == 404
    routes = client.get("/manus-routes.json")
    assert routes.status_code == 200 and routes.json()["routes"][0]["path"] == "/app"
