"""Command line tools.

``seed``         ingest Saavn playlists (pseudo-users) and their tracks in bulk.
``analyze``      resumable MIR + embedding batch job over ingested tracks.
``build-index``  rebuild the hnswlib index file from stored embeddings.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import random
import sys
import time

from .config import Settings
from .db import Database
from .ingest import catalog_counts, write_batch
from .sources.base import PlaylistRecord
from .sources.saavn import SaavnAdapter, UpstreamError

DEFAULT_QUERIES = [
    "chill", "workout", "party", "romantic", "sad", "focus", "devotional", "lofi",
    "road trip", "sleep", "dance", "90s", "retro", "indie", "rock", "hip hop",
]
DEFAULT_LANGUAGES = ["hindi", "english", "tamil", "telugu", "punjabi"]


async def seed(queries: list[str], languages: list[str], per_query: int, songs_per_playlist: int,
               target_playlists: int, seed_value: int, write_every: int = 20) -> dict:
    settings = Settings.from_env()
    db = Database(settings.database_url)
    db.create_schema()
    adapter = SaavnAdapter(settings.saavn_base_url)
    rng = random.Random(seed_value)
    pairs = [(q, lang) for q in queries for lang in languages]
    rng.shuffle(pairs)
    t0 = time.perf_counter()
    timings = {"fetch_s": 0.0, "write_s": 0.0}
    failures = 0
    written = 0

    async def search(q: str, lang: str):
        try:
            return await adapter.search_playlists(f"{q} {lang}", limit=per_query)
        except UpstreamError:
            return None

    async def fetch(pid: str) -> PlaylistRecord | None:
        try:
            return await adapter.get_playlist(pid, limit=songs_per_playlist)
        except UpstreamError:
            return None

    try:
        results = await asyncio.gather(*(search(q, lang) for q, lang in pairs))
        failures += sum(r is None for r in results)
        candidates = list(dict.fromkeys(s.source_id for r in results if r for s in r))
        buffer: list[PlaylistRecord] = []
        for start in range(0, len(candidates), write_every):
            if written >= target_playlists:
                break
            f0 = time.perf_counter()
            batch = await asyncio.gather(*(fetch(pid) for pid in candidates[start : start + write_every]))
            timings["fetch_s"] += time.perf_counter() - f0
            failures += sum(b is None for b in batch)
            buffer = [b for b in batch if b and b.tracks][: max(0, target_playlists - written)]
            if buffer:
                w0 = time.perf_counter()
                with db.session() as s:
                    write_batch(s, playlists=buffer)
                timings["write_s"] += time.perf_counter() - w0
                written += len(buffer)
                print(f"  {written} playlists written ({time.perf_counter() - t0:.1f}s)", file=sys.stderr)
        with db.session() as s:
            counts = catalog_counts(s)
    finally:
        await adapter.aclose()
        db.dispose()
    return {
        "playlists_written_this_run": written,
        "candidate_playlists": len(candidates),
        "failed_requests": failures,
        "elapsed_s": round(time.perf_counter() - t0, 1),
        "fetch_s": round(timings["fetch_s"], 1),
        "db_write_s": round(timings["write_s"], 1),
        "counts": counts,
    }


def analyze(limit: int, workers: int, retry_failed: bool, rebuild_index: bool) -> dict:
    from .mir.analyze import build_index, run_analysis
    from .mir.embed import MusiCNNEmbedder

    settings = Settings.from_env()
    db = Database(settings.database_url)
    embedder = MusiCNNEmbedder(threads=2)

    def progress(n: int, total: int) -> None:
        if n % 25 == 0 or n == total:
            print(f"  analyzed {n}/{total}", file=sys.stderr)

    try:
        report = run_analysis(db, embedder, limit=limit, workers=workers, retry_failed=retry_failed,
                              progress=progress)
        result = {"model": embedder.name, "model_version": embedder.version, "dim": embedder.dim,
                  **report.summary()}
        if rebuild_index:
            i0 = time.perf_counter()
            index = build_index(db, embedder.version)
            result["index"] = {"vectors": index.meta.count if index else 0,
                               "build_s": round(time.perf_counter() - i0, 2)}
    finally:
        db.dispose()
    return result


def rebuild_index() -> dict:
    from .mir.analyze import build_index
    from .mir.embed import MODEL_VERSION

    db = Database(Settings.from_env().database_url)
    try:
        index = build_index(db, MODEL_VERSION)
    finally:
        db.dispose()
    return {"vectors": index.meta.count if index else 0}


def main() -> None:
    logging.basicConfig(level=logging.WARNING)
    parser = argparse.ArgumentParser(prog="tunesort")
    sub = parser.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("seed", help="ingest Saavn playlists as pseudo-users")
    s.add_argument("--queries", nargs="*", default=DEFAULT_QUERIES)
    s.add_argument("--languages", nargs="*", default=DEFAULT_LANGUAGES)
    s.add_argument("--per-query", type=int, default=3)
    s.add_argument("--songs-per-playlist", type=int, default=50)
    s.add_argument("--target", type=int, default=120, help="stop after this many playlists")
    s.add_argument("--seed", type=int, default=42)
    a = sub.add_parser("analyze", help="extract MIR features + embeddings (resumable)")
    a.add_argument("--limit", type=int, default=100)
    a.add_argument("--workers", type=int, default=4)
    a.add_argument("--retry-failed", action="store_true")
    a.add_argument("--no-index", action="store_true", help="skip rebuilding the hnswlib index")
    sub.add_parser("build-index", help="rebuild the hnswlib index from stored embeddings")
    args = parser.parse_args()
    if args.cmd == "seed":
        result = asyncio.run(seed(args.queries, args.languages, args.per_query, args.songs_per_playlist,
                                  args.target, args.seed))
    elif args.cmd == "analyze":
        result = analyze(args.limit, args.workers, args.retry_failed, not args.no_index)
    else:
        result = rebuild_index()
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
