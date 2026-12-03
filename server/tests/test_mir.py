from __future__ import annotations

import numpy as np
import pytest
from sqlalchemy import func, select

SR = 16000


def click_track(bpm: float, seconds: float = 20.0) -> np.ndarray:
    y = np.zeros(int(SR * seconds), dtype=np.float32)
    step = int(SR * 60 / bpm)
    burst = (np.hanning(400) * np.sin(2 * np.pi * 1000 * np.arange(400) / SR)).astype(np.float32)
    for start in range(0, len(y) - 400, step):
        y[start : start + 400] += burst
    return y


def chord(freqs: list[float], seconds: float = 8.0) -> np.ndarray:
    t = np.arange(int(SR * seconds)) / SR
    return (sum(np.sin(2 * np.pi * f * t) for f in freqs) / len(freqs) * 0.3).astype(np.float32)


def test_features_bpm_key_and_shapes():
    pytest.importorskip("librosa")
    from tunesort.mir.features import compute_features

    f = compute_features(click_track(120), SR)
    assert abs(f["bpm"] - 120) < 4 or abs(f["bpm"] - 60) < 2 or abs(f["bpm"] - 240) < 8
    assert len(f["mfcc_mean"]) == 20 and len(f["chroma_mean"]) == 12
    assert {"centroid_hz", "rolloff_hz", "flatness", "zcr"} <= set(f["spectral"])

    c_major = compute_features(chord([261.63, 329.63, 392.00, 523.25]), SR)
    assert (c_major["key"], c_major["mode"]) == ("C", "major")
    a_minor = compute_features(chord([220.00, 261.63, 329.63, 440.0]), SR)
    assert (a_minor["key"], a_minor["mode"]) == ("A", "minor")


def test_clip_window_centres():
    from tunesort.mir.audio import clip_window

    assert clip_window(200) == (85.0, 30.0)
    assert clip_window(20) == (0.0, 20.0)
    assert clip_window(None) == (0.0, 30.0)


def test_musicnn_input_shape():
    pytest.importorskip("librosa")
    from tunesort.mir.embed import musicnn_input

    patches = musicnn_input(np.zeros(SR * 30, dtype=np.float32))
    assert patches.shape[1:] == (187, 96) and patches.shape[0] >= 9


def test_bulk_upsert_idempotent(client, song, playlist):
    from tunesort.ingest import write_batch
    from tunesort.models import PlaylistTrack, Track, TrackArtist
    from tunesort.sources.saavn import normalize_playlist

    rec = normalize_playlist(playlist)
    db = client.app.state.db
    with db.session() as s:
        first = write_batch(s, playlists=[rec], chunk=1)  # tiny chunks exercise batching
    rec.tracks[0].title = "Renamed"
    with db.session() as s:
        write_batch(s, playlists=[rec], chunk=1)
        assert s.scalar(select(func.count()).select_from(Track)) == 1
        assert s.scalar(select(func.count()).select_from(TrackArtist)) == 2
        assert s.scalar(select(func.count()).select_from(PlaylistTrack)) == 1
        assert s.get(Track, "saavn:abc123").title == "Renamed"
    assert first["playlists"] == 1 and first["memberships"] == 1


class FakeEmbedder:
    name = "fake"
    version = "fake-1"
    dim = 4

    def embed(self, y, sr):
        v = np.array([y.mean(), y.std(), 1.0, float(len(y) % 7)], dtype=np.float32)
        return v / np.linalg.norm(v)


def _seed_tracks(db, n: int) -> list[str]:
    from tunesort.ingest import write_batch
    from tunesort.sources.base import AlbumRef, TrackRecord

    recs = [TrackRecord(source="saavn", source_id=f"t{i}", title=f"T{i}", duration_s=200, language="hindi",
                        year=2020, release_date="2020", label=None, play_count=n - i, explicit=False,
                        album=AlbumRef(None, None), analysis_stream_url=f"https://cdn.test/{i}.mp4")
            for i in range(n)]
    with db.session() as s:
        write_batch(s, tracks=recs)
    return [f"saavn:t{i}" for i in range(n)]


def test_analysis_is_resumable_and_never_keeps_audio(client, tmp_path):
    from tunesort.mir.analyze import build_index, run_analysis
    from tunesort.mir.audio import ClipError
    from tunesort.models import TrackFeatures

    db = client.app.state.db
    ids = _seed_tracks(db, 6)
    calls: list[str] = []

    def fake_fetch(url, duration):
        calls.append(url)
        if url.endswith("/5.mp4"):
            raise ClipError("403 forbidden")
        rng = np.random.default_rng(len(calls))
        return rng.standard_normal(SR * 3).astype(np.float32) * (0.1 + 0.05 * int(url[-5])), 85.0

    def fake_features(y, sr):
        return {"bpm": 100.0, "key": "C", "mode": "major", "key_strength": 0.5, "loudness_db": -12.0,
                "spectral": {}, "mfcc_mean": [0.0] * 20, "chroma_mean": [0.0] * 12}

    r1 = run_analysis(db, FakeEmbedder(), limit=3, workers=2, fetch=fake_fetch, features=fake_features)
    assert (r1.analyzed, r1.failed) == (3, 0)
    r2 = run_analysis(db, FakeEmbedder(), limit=10, workers=2, fetch=fake_fetch, features=fake_features)
    assert (r2.analyzed, r2.failed, r2.skipped_existing) == (2, 1, 3)
    assert len(calls) == 6  # nothing analyzed twice
    r3 = run_analysis(db, FakeEmbedder(), limit=10, workers=2, fetch=fake_fetch, features=fake_features)
    assert r3.requested == 0

    with db.session() as s:
        rows = s.scalars(select(TrackFeatures)).all()
        assert {r.status for r in rows} == {"ok", "failed"}
        ok = [r for r in rows if r.status == "ok"]
        assert all(r.embedding_dim == 4 and len(r.embedding) == 16 for r in ok)
        assert all(r.model_version == "fake-1" for r in rows)
        stored_cols = set(TrackFeatures.__table__.columns.keys())
        assert not {"audio", "samples", "pcm"} & stored_cols

    index = build_index(db, "fake-1", directory=tmp_path / "idx")
    assert index.meta.count == 5 and (tmp_path / "idx" / "fake-1.hnsw").is_file()
    neighbours = index.similar(ids[0], k=3)
    assert len(neighbours) == 3 and ids[0] not in [n for n, _ in neighbours]
    assert all(-1.0 <= score <= 1.0 for _, score in neighbours)


def test_index_roundtrip_and_similar_endpoint(client, tmp_path):
    from tunesort.mir.index import VectorIndex

    db = client.app.state.db
    ids = _seed_tracks(db, 5)
    rng = np.random.default_rng(42)
    vecs = rng.standard_normal((5, 8)).astype(np.float32)
    vecs[1] = vecs[0] + 0.01  # near-duplicate of track 0
    vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)
    VectorIndex.build(ids, vecs, "fake", "v-test").save(tmp_path)
    loaded = VectorIndex.load("v-test", tmp_path)
    assert loaded.similar(ids[0], k=1)[0][0] == ids[1]

    assert client.get("/tracks/t0/similar").status_code == 503  # nothing loaded in this app
    client.app.state.vector_index = loaded
    r = client.get("/tracks/t0/similar", params={"k": 2})
    assert r.status_code == 200
    body = r.json()
    assert body["seed"]["id"] == "saavn:t0" and body["results"][0]["id"] == "saavn:t1"
    assert body["results"][0]["similarity"] > 0.99 and body["model"]["dim"] == 8
    assert client.get("/api/tracks/saavn:missing/similar").status_code == 404
    listing = client.get("/tracks", params={"limit": 2}).json()
    assert [i["id"] for i in listing["items"]] == ["saavn:t0", "saavn:t1"]


def test_proxy_decodes_entities_but_not_urls():
    from tunesort.api.catalog import decode_entities

    payload = {"data": {"results": [{"name": "Tu Mil Jaaye (From &quot;KING&quot;)",
                                     "album": {"name": "A &amp; B", "url": "https://x/?a=1&amp;b=2"},
                                     "downloadUrl": [{"quality": "160kbps", "url": "https://c/x&amp;y"}]}]}}
    out = decode_entities(payload)["data"]["results"][0]
    assert out["name"] == 'Tu Mil Jaaye (From "KING")'
    assert out["album"]["name"] == "A & B"
    assert out["album"]["url"] == "https://x/?a=1&amp;b=2"
    assert out["downloadUrl"][0]["url"] == "https://c/x&amp;y"


def test_centering_spreads_scores_and_dotted_version_filenames(tmp_path):
    from tunesort.mir.index import VectorIndex

    rng = np.random.default_rng(0)
    # Non-negative vectors with a large shared component, like MusiCNN outputs.
    raw = np.abs(rng.normal(size=(60, 16))).astype(np.float32) + 3.0
    ids = [f"t{i}" for i in range(60)]
    plain = VectorIndex.build(ids, raw, "m", "m-1.0", center=False)
    centered = VectorIndex.build(ids, raw, "m", "m-1.0")
    plain_scores = [s for _, s in plain.similar("t0", k=10)]
    centered_scores = [s for _, s in centered.similar("t0", k=10)]
    assert min(plain_scores) > 0.95  # raw cosine is compressed near 1
    assert max(centered_scores) - min(centered_scores) > max(plain_scores) - min(plain_scores)
    assert centered.meta.centered and len(centered.meta.mean) == 16

    path = centered.save(tmp_path)
    assert path.name == "m-1.0.hnsw" and (tmp_path / "m-1.0.json").is_file()
    loaded = VectorIndex.load("m-1.0", tmp_path)
    assert loaded is not None and loaded.meta.centered
    assert [t for t, _ in loaded.similar("t0", k=5)] == [t for t, _ in centered.similar("t0", k=5)]
