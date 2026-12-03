"""Resumable offline analysis job (``python -m tunesort.cli analyze --limit N``).

For each pending track: decode the middle 30 s of its 160 kbps stream into
memory, compute MIR descriptors and the MusiCNN embedding, drop the audio,
and upsert one ``track_features`` row. Tracks that already have a row for the
current model version are skipped, so the job can be stopped and restarted
anywhere (locally or on a temporary worker pointed at the same database).
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np
from sqlalchemy import select

from ..db import Database
from ..ingest import _upsert
from ..models import Track, TrackFeatures, utcnow
from .audio import SAMPLE_RATE, ClipError, fetch_clip
from .index import DEFAULT_INDEX_DIR, VectorIndex

log = logging.getLogger("tunesort.analyze")


class Embedder(Protocol):
    name: str
    version: str
    dim: int

    def embed(self, y: np.ndarray, sr: int) -> np.ndarray: ...


ClipFetcher = Callable[[str, float | None], tuple[np.ndarray, float]]
FeatureFn = Callable[[np.ndarray, int], dict[str, Any]]


@dataclass
class AnalyzeReport:
    requested: int = 0
    analyzed: int = 0
    failed: int = 0
    skipped_existing: int = 0
    wall_s: float = 0.0
    per_track_ms: list[int] = field(default_factory=list)
    fetch_ms: list[int] = field(default_factory=list)
    compute_ms: list[int] = field(default_factory=list)
    errors: dict[str, int] = field(default_factory=dict)

    def summary(self) -> dict[str, Any]:
        times = np.array(self.per_track_ms or [0])
        return {
            "requested": self.requested,
            "analyzed": self.analyzed,
            "failed": self.failed,
            "already_analyzed_before_run": self.skipped_existing,
            "wall_seconds": round(self.wall_s, 1),
            "throughput_tracks_per_min": round(60 * self.analyzed / self.wall_s, 1) if self.wall_s else 0,
            "wall_ms_per_track": int(1000 * self.wall_s / self.analyzed) if self.analyzed else None,
            "per_track_latency_ms": {"mean": int(times.mean()), "p50": int(np.percentile(times, 50)),
                                     "p95": int(np.percentile(times, 95))},
            "fetch_ms_mean": int(np.mean(self.fetch_ms)) if self.fetch_ms else None,
            "compute_ms_mean": int(np.mean(self.compute_ms)) if self.compute_ms else None,
            "errors": self.errors,
        }


def pending_tracks(db: Database, model_version: str, limit: int, retry_failed: bool = False) -> tuple[list[Track], int]:
    with db.session() as s:
        done_q = select(TrackFeatures.track_id).where(TrackFeatures.model_version == model_version)
        if retry_failed:
            done_q = done_q.where(TrackFeatures.status == "ok")
        done = set(s.scalars(done_q).all())
        rows = s.scalars(
            select(Track).where(Track.analysis_stream_url.is_not(None)).order_by(Track.play_count.desc(), Track.id)
        ).all()
    todo = [t for t in rows if t.id not in done]
    return todo[:limit], len(done)


def analyze_one(track: Track, embedder: Embedder, fetch: ClipFetcher, features: FeatureFn,
                lock: threading.Lock) -> dict[str, Any]:
    started = time.perf_counter()
    base = {"track_id": track.id, "model_name": embedder.name, "model_version": embedder.version}
    try:
        y, start = fetch(track.analysis_stream_url, track.duration_s)
        fetched = time.perf_counter()
        try:
            feats = features(y, SAMPLE_RATE)
            with lock:  # ONNX session is shared; serialize inference
                vec = embedder.embed(y, SAMPLE_RATE)
            clip_len = round(len(y) / SAMPLE_RATE, 2)
        finally:
            del y  # audio is discarded immediately; never persisted
        row = {
            **base, "status": "ok", "error": None, "embedding_dim": int(vec.shape[0]),
            "embedding": np.asarray(vec, dtype=np.float32).tobytes(),
            "clip_start_s": start, "clip_duration_s": clip_len, **feats,
            "_fetch_ms": int((fetched - started) * 1000),
            "_compute_ms": int((time.perf_counter() - fetched) * 1000),
        }
    except (ClipError, ValueError, RuntimeError) as exc:
        row = {**base, "status": "failed", "error": str(exc)[:255], "embedding_dim": None, "embedding": None,
               "bpm": None, "key": None, "mode": None, "key_strength": None, "loudness_db": None,
               "spectral": None, "mfcc_mean": None, "chroma_mean": None, "clip_start_s": None,
               "clip_duration_s": None}
    row["analysis_ms"] = int((time.perf_counter() - started) * 1000)
    row["analyzed_at"] = utcnow()
    return row


def run_analysis(db: Database, embedder: Embedder, limit: int, workers: int = 4,
                 fetch: ClipFetcher = fetch_clip, features: FeatureFn | None = None,
                 flush_every: int = 25, retry_failed: bool = False,
                 progress: Callable[[int, int], None] | None = None) -> AnalyzeReport:
    if features is None:
        from .features import compute_features as features
    db.create_schema()
    todo, done_before = pending_tracks(db, embedder.version, limit, retry_failed)
    report = AnalyzeReport(requested=len(todo), skipped_existing=done_before)
    lock = threading.Lock()
    if todo:  # warm up numba/ONNX once so JIT compilation is not billed to the first tracks
        warm = np.random.default_rng(0).standard_normal(SAMPLE_RATE * 5).astype(np.float32) * 0.1
        features(warm, SAMPLE_RATE)
        embedder.embed(warm, SAMPLE_RATE)
    buffer: list[dict[str, Any]] = []
    t0 = time.perf_counter()

    def flush() -> None:
        if buffer:
            with db.session() as s:
                _upsert(s, TrackFeatures.__table__, list(buffer), ["track_id"])
            buffer.clear()

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = [pool.submit(analyze_one, t, embedder, fetch, features, lock) for t in todo]
        for n, fut in enumerate(as_completed(futures), 1):
            row = fut.result()
            f_ms, c_ms = row.pop("_fetch_ms", None), row.pop("_compute_ms", None)
            if row["status"] == "ok":
                report.analyzed += 1
                report.per_track_ms.append(row["analysis_ms"])
                report.fetch_ms.append(f_ms)
                report.compute_ms.append(c_ms)
            else:
                report.failed += 1
                key = (row["error"] or "error").split(":")[0][:60]
                report.errors[key] = report.errors.get(key, 0) + 1
            buffer.append(row)
            if len(buffer) >= flush_every:
                flush()
            if progress:
                progress(n, len(todo))
    flush()
    report.wall_s = time.perf_counter() - t0
    return report


def load_vectors(db: Database, model_version: str) -> tuple[list[str], np.ndarray, str]:
    with db.session() as s:
        rows = s.execute(
            select(TrackFeatures.track_id, TrackFeatures.embedding, TrackFeatures.embedding_dim, TrackFeatures.model_name)
            .where(TrackFeatures.model_version == model_version, TrackFeatures.status == "ok")
            .order_by(TrackFeatures.track_id)
        ).all()
    if not rows:
        return [], np.zeros((0, 0), dtype=np.float32), ""
    dim = rows[0][2]
    ids = [r[0] for r in rows if r[2] == dim and r[1]]
    vecs = np.stack([np.frombuffer(r[1], dtype=np.float32) for r in rows if r[2] == dim and r[1]])
    return ids, vecs, rows[0][3]


def build_index(db: Database, model_version: str, directory=DEFAULT_INDEX_DIR) -> VectorIndex | None:
    ids, vecs, model_name = load_vectors(db, model_version)
    if not ids:
        return None
    index = VectorIndex.build(ids, vecs, model_name=model_name, model_version=model_version)
    index.save(directory)
    return index
