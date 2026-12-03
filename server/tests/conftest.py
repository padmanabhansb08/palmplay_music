from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

SONG = {
    "id": "abc123",
    "name": "Tum Hi Ho &amp; More",
    "type": "song",
    "year": "2013",
    "releaseDate": None,
    "duration": 262,
    "label": "T-Series &quot;Music&quot;",
    "explicitContent": False,
    "playCount": 1234567,
    "language": "Hindi",
    "hasLyrics": False,
    "url": "https://www.jiosaavn.com/song/x/abc123",
    "album": {"id": "al1", "name": "Aashiqui 2", "url": "https://www.jiosaavn.com/album/al1"},
    "artists": {
        "primary": [{"id": "ar1", "name": "Arijit Singh", "role": "primary_artists", "image": [], "type": "artist", "url": ""}],
        "featured": [],
        "all": [
            {"id": "ar1", "name": "Arijit Singh", "role": "singer", "image": [], "type": "artist", "url": ""},
            {"id": "ar2", "name": "Mithoon", "role": "music", "image": [], "type": "artist", "url": ""},
        ],
    },
    "image": [{"quality": "50x50", "url": "s.jpg"}, {"quality": "500x500", "url": "l.jpg"}],
    "downloadUrl": [
        {"quality": "12kbps", "url": "u12"},
        {"quality": "96kbps", "url": "u96"},
        {"quality": "160kbps", "url": "u160"},
        {"quality": "320kbps", "url": "u320"},
    ],
}

PLAYLIST = {
    "id": "pl9",
    "name": "Lo-Fi Chill &amp; Study",
    "description": "Relax &amp; focus with Hindi lo-fi.",
    "language": "hindi",
    "songCount": 1,
    "playCount": 900,
    "image": [{"quality": "500x500", "url": "p.jpg"}],
    "songs": [SONG],
}


@pytest.fixture()
def song() -> dict:
    import copy

    return copy.deepcopy(SONG)


@pytest.fixture()
def playlist() -> dict:
    import copy

    return copy.deepcopy(PLAYLIST)


@pytest.fixture()
def settings(tmp_path):
    from tunesort.config import Settings

    dist = tmp_path / "dist"
    (dist / "pamplay-frontend").mkdir(parents=True)
    (dist / "pamplay-frontend" / "home.html").write_text("<html>home</html>")
    (dist / "pamplay-frontend" / "app.js").write_text("console.log(1)")
    (dist / "manus-routes.json").write_text('{"routes":[{"path":"/app"}]}')
    return Settings(
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        saavn_base_url="https://saavn.test",
        static_dir=dist,
        ingest_on_proxy=True,
        cache_ttl_s=60,
        seed=42,
        index_dir=tmp_path / "index",
    )


@pytest.fixture()
def client(settings):
    from fastapi.testclient import TestClient

    from tunesort.app import create_app
    from tunesort.sources.saavn import SaavnAdapter, Throttle

    adapter = SaavnAdapter(settings.saavn_base_url, throttle=Throttle(rate_per_s=1000, burst=1000), backoff_base_s=0.001)
    app = create_app(settings, adapter=adapter)
    with TestClient(app) as c:
        yield c
