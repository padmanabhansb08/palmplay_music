"""Bulk, idempotent ingest of normalized source records.

Rows are written with dialect-native upserts (MySQL ``ON DUPLICATE KEY UPDATE``,
SQLite ``ON CONFLICT``) in chunks of ``CHUNK`` rows, each chunk committed as
its own transaction. This replaced per-row ORM round trips, which were far
too slow against the remote managed database.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Any

from sqlalchemy import Table, delete, func, select
from sqlalchemy.orm import Session

from .models import Album, Artist, Event, Playlist, PlaylistTrack, Track, TrackArtist, utcnow
from .sources.base import PlaylistRecord, TrackRecord

CHUNK = 500


def track_key(source: str, source_id: str) -> str:
    return f"{source}:{source_id}"


def _chunks(rows: Sequence[Any], size: int) -> Iterable[Sequence[Any]]:
    for start in range(0, len(rows), size):
        yield rows[start : start + size]


def _upsert(session: Session, table: Table, rows: list[dict], pk: list[str], chunk: int = CHUNK) -> int:
    """Insert-or-update ``rows`` in transactions of ``chunk`` rows."""

    if not rows:
        return 0
    dialect = session.get_bind().dialect.name
    update_cols = [c for c in rows[0] if c not in pk]
    for part in _chunks(rows, chunk):
        if dialect == "mysql":
            from sqlalchemy.dialects.mysql import insert

            stmt = insert(table).values(list(part))
            stmt = (
                stmt.on_duplicate_key_update({c: stmt.inserted[c] for c in update_cols})
                if update_cols
                else stmt.prefix_with("IGNORE")
            )
        else:
            from sqlalchemy.dialects.sqlite import insert

            stmt = insert(table).values(list(part))
            stmt = (
                stmt.on_conflict_do_update(index_elements=pk, set_={c: stmt.excluded[c] for c in update_cols})
                if update_cols
                else stmt.on_conflict_do_nothing(index_elements=pk)
            )
        session.execute(stmt)
        session.commit()
    return len(rows)


def _delete_in(session: Session, column, keys: list[str], chunk: int = CHUNK) -> None:
    for part in _chunks(keys, chunk):
        session.execute(delete(column.table).where(column.in_(list(part))))
        session.commit()


def write_batch(
    session: Session,
    tracks: Iterable[TrackRecord] = (),
    playlists: Iterable[PlaylistRecord] = (),
    chunk: int = CHUNK,
) -> dict[str, int]:
    """Bulk-write tracks (with albums, artists, credits) and playlists with membership."""

    playlists = list(playlists)
    all_tracks: dict[str, TrackRecord] = {}
    for rec in list(tracks) + [t for p in playlists for t in p.tracks]:
        if rec.source_id:
            all_tracks[track_key(rec.source, rec.source_id)] = rec

    now = utcnow()
    albums: dict[str, dict] = {}
    artists: dict[str, dict] = {}
    track_rows: list[dict] = []
    credit_rows: list[dict] = []
    for tid, rec in all_tracks.items():
        album_id = track_key(rec.source, rec.album.id) if rec.album.id else None
        if album_id:
            albums[album_id] = {"id": album_id, "source": rec.source, "name": rec.album.name and rec.album.name[:255], "url": rec.album.url}
        for pos, credit in enumerate(rec.artists):
            aid = track_key(rec.source, credit.id)
            artists[aid] = {"id": aid, "source": rec.source, "name": credit.name[:255], "image_url": credit.image_url}
            credit_rows.append({"track_id": tid, "artist_id": aid, "role": credit.role[:48], "position": pos})
        track_rows.append(
            {
                "id": tid,
                "source": rec.source,
                "source_id": rec.source_id,
                "title": rec.title[:255],
                "duration_s": rec.duration_s,
                "language": rec.language,
                "year": rec.year,
                "release_date": rec.release_date,
                "label": rec.label[:255] if rec.label else None,
                "play_count": rec.play_count,
                "explicit": rec.explicit,
                "album_id": album_id,
                "image_url": rec.image_url,
                "analysis_stream_url": rec.analysis_stream_url,
                "page_url": rec.page_url,
                "ingested_at": now,
                "updated_at": now,
            }
        )

    # Keep the original first-ingest time on updates.
    _upsert(session, Album.__table__, list(albums.values()), ["id"], chunk)
    _upsert(session, Artist.__table__, list(artists.values()), ["id"], chunk)
    if track_rows:
        existing = set()
        for part in _chunks([r["id"] for r in track_rows], chunk):
            existing.update(session.scalars(select(Track.id).where(Track.id.in_(list(part)))).all())
        new_rows = [r for r in track_rows if r["id"] not in existing]
        upd_rows = [{k: v for k, v in r.items() if k != "ingested_at"} for r in track_rows if r["id"] in existing]
        _upsert(session, Track.__table__, new_rows, ["id"], chunk)
        _upsert(session, Track.__table__, upd_rows, ["id"], chunk)
    _delete_in(session, TrackArtist.track_id, list(all_tracks), chunk)
    _upsert(session, TrackArtist.__table__, credit_rows, ["track_id", "artist_id"], chunk)

    playlist_rows: list[dict] = []
    member_rows: list[dict] = []
    for rec in playlists:
        pid = track_key(rec.source, rec.source_id)
        playlist_rows.append(
            {
                "id": pid,
                "source": rec.source,
                "source_id": rec.source_id,
                "name": rec.name[:255],
                "description": rec.description,
                "language": rec.language,
                "song_count": rec.song_count,
                "play_count": rec.play_count,
                "image_url": rec.image_url,
                "fetched_at": now,
            }
        )
        seen: set[str] = set()
        for pos, t in enumerate(rec.tracks):
            tid = track_key(t.source, t.source_id)
            if tid not in seen:
                seen.add(tid)
                member_rows.append({"playlist_id": pid, "track_id": tid, "position": pos})
    _upsert(session, Playlist.__table__, playlist_rows, ["id"], chunk)
    _delete_in(session, PlaylistTrack.playlist_id, [r["id"] for r in playlist_rows], chunk)
    _upsert(session, PlaylistTrack.__table__, member_rows, ["playlist_id", "track_id"], chunk)

    return {
        "tracks": len(track_rows),
        "albums": len(albums),
        "artists": len(artists),
        "credits": len(credit_rows),
        "playlists": len(playlist_rows),
        "memberships": len(member_rows),
    }


def upsert_tracks(session: Session, records: Iterable[TrackRecord]) -> list[str]:
    records = [r for r in records if r.source_id]
    write_batch(session, tracks=records)
    return list(dict.fromkeys(track_key(r.source, r.source_id) for r in records))


def upsert_playlist(session: Session, rec: PlaylistRecord) -> str:
    write_batch(session, playlists=[rec])
    return track_key(rec.source, rec.source_id)


def catalog_counts(session: Session) -> dict[str, int]:
    from .models import TrackFeatures

    return {
        name: int(session.scalar(select(func.count()).select_from(model)) or 0)
        for name, model in (
            ("tracks", Track),
            ("artists", Artist),
            ("albums", Album),
            ("playlists", Playlist),
            ("playlist_tracks", PlaylistTrack),
            ("events", Event),
            ("track_features", TrackFeatures),
        )
    }
