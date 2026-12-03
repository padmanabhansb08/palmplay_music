"""ORM models: catalog (tracks/artists/albums), playlists as pseudo-users, events."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


class Artist(Base):
    __tablename__ = "artists"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)  # "<source>:<id>"
    source: Mapped[str] = mapped_column(String(24))
    name: Mapped[str] = mapped_column(String(255))
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)


class Album(Base):
    __tablename__ = "albums"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    source: Mapped[str] = mapped_column(String(24))
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    url: Mapped[str | None] = mapped_column(Text, nullable=True)


class Track(Base):
    __tablename__ = "tracks"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)  # "<source>:<id>"
    source: Mapped[str] = mapped_column(String(24))
    source_id: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(255))
    duration_s: Mapped[int | None] = mapped_column(Integer, nullable=True)
    language: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    release_date: Mapped[str | None] = mapped_column(String(16), nullable=True)
    label: Mapped[str | None] = mapped_column(String(255), nullable=True)
    play_count: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    explicit: Mapped[bool] = mapped_column(Boolean, default=False)
    album_id: Mapped[str | None] = mapped_column(ForeignKey("albums.id"), nullable=True)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    analysis_stream_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    page_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)

    credits: Mapped[list["TrackArtist"]] = relationship(
        back_populates="track", cascade="all, delete-orphan", order_by="TrackArtist.position"
    )


class TrackArtist(Base):
    __tablename__ = "track_artists"

    track_id: Mapped[str] = mapped_column(ForeignKey("tracks.id"), primary_key=True)
    artist_id: Mapped[str] = mapped_column(ForeignKey("artists.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(48))
    position: Mapped[int] = mapped_column(Integer, default=0)

    track: Mapped[Track] = relationship(back_populates="credits")
    artist: Mapped[Artist] = relationship()


class Playlist(Base):
    """Editorial/user playlist; acts as a pseudo-user for collaborative filtering."""

    __tablename__ = "playlists"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    source: Mapped[str] = mapped_column(String(24))
    source_id: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    language: Mapped[str | None] = mapped_column(String(32), nullable=True)
    song_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    play_count: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    weak_labels: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class PlaylistTrack(Base):
    __tablename__ = "playlist_tracks"

    playlist_id: Mapped[str] = mapped_column(ForeignKey("playlists.id"), primary_key=True)
    track_id: Mapped[str] = mapped_column(ForeignKey("tracks.id"), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, default=0)


class Event(Base):
    """App-generated play/skip/like signals: the only real preference data."""

    __tablename__ = "events"
    __table_args__ = (
        Index("ix_events_user_time", "user_id", "created_at"),
        Index("ix_events_track", "track_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64))
    session_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    track_id: Mapped[str] = mapped_column(String(96))  # "<source>:<id>"; may precede ingest
    event_type: Mapped[str] = mapped_column(String(16))
    position_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    track_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    context: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    client_ts: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class TrackFeatures(Base):
    """Audio descriptors and embedding derived from a transient 30 s clip.

    Only numbers are stored; the audio itself is never written or served.
    """

    __tablename__ = "track_features"

    track_id: Mapped[str] = mapped_column(String(96), primary_key=True)  # "<source>:<id>"
    status: Mapped[str] = mapped_column(String(16), default="ok")  # ok | failed
    error: Mapped[str | None] = mapped_column(String(255), nullable=True)
    model_name: Mapped[str] = mapped_column(String(64))
    model_version: Mapped[str] = mapped_column(String(32), index=True)
    embedding_dim: Mapped[int | None] = mapped_column(Integer, nullable=True)
    embedding: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)  # float32, L2-normalized
    bpm: Mapped[float | None] = mapped_column(Float, nullable=True)
    key: Mapped[str | None] = mapped_column(String(4), nullable=True)
    mode: Mapped[str | None] = mapped_column(String(8), nullable=True)
    key_strength: Mapped[float | None] = mapped_column(Float, nullable=True)
    loudness_db: Mapped[float | None] = mapped_column(Float, nullable=True)  # RMS dBFS of the clip
    spectral: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    mfcc_mean: Mapped[list | None] = mapped_column(JSON, nullable=True)
    chroma_mean: Mapped[list | None] = mapped_column(JSON, nullable=True)
    clip_start_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    clip_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    analysis_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    analyzed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
