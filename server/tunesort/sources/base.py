"""Source-agnostic catalog interface.

Every music source (JioSaavn today, local files or other APIs later) implements
:class:`SourceAdapter` and returns the normalized dataclasses below, so the
ingest pipeline, MIR extraction and recommenders never depend on one provider's
response shape.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class ArtistCredit:
    """An artist credited on a track, with the role reported by the source."""

    id: str
    name: str
    role: str = "primary_artists"
    image_url: str | None = None


@dataclass(frozen=True)
class AlbumRef:
    id: str | None
    name: str | None
    url: str | None = None


@dataclass
class TrackRecord:
    """Normalized track metadata used by every downstream module."""

    source: str
    source_id: str
    title: str
    duration_s: int | None
    language: str | None
    year: int | None
    release_date: str | None
    label: str | None
    play_count: int | None
    explicit: bool
    album: AlbumRef
    artists: list[ArtistCredit] = field(default_factory=list)
    image_url: str | None = None
    # Stream used only for transient audio analysis; never persisted as audio.
    analysis_stream_url: str | None = None
    page_url: str | None = None

    @property
    def primary_artist_names(self) -> list[str]:
        names = [a.name for a in self.artists if a.role in {"primary_artists", "primary", "singer"}]
        return names or [a.name for a in self.artists[:1]]


@dataclass
class PlaylistRecord:
    """A playlist; used as a pseudo-user for collaborative filtering."""

    source: str
    source_id: str
    name: str
    description: str | None
    language: str | None
    song_count: int | None
    play_count: int | None
    image_url: str | None = None
    tracks: list[TrackRecord] = field(default_factory=list)


@dataclass
class PlaylistSummary:
    source: str
    source_id: str
    name: str
    language: str | None
    song_count: int | None
    image_url: str | None = None


class SourceAdapter(ABC):
    """Contract every catalog source implements."""

    name: str

    @abstractmethod
    async def search_tracks(self, query: str, limit: int = 20, page: int = 0) -> list[TrackRecord]: ...

    @abstractmethod
    async def get_tracks(self, ids: list[str]) -> list[TrackRecord]: ...

    @abstractmethod
    async def search_playlists(self, query: str, limit: int = 20, page: int = 0) -> list[PlaylistSummary]: ...

    @abstractmethod
    async def get_playlist(self, playlist_id: str, limit: int = 100) -> PlaylistRecord | None: ...

    @abstractmethod
    async def get_album_tracks(self, album_id: str) -> list[TrackRecord]: ...

    @abstractmethod
    async def get_artist_tracks(self, artist_id: str, page: int = 0) -> list[TrackRecord]: ...

    @abstractmethod
    async def raw(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        """Return the provider's raw JSON (used by the player-compatible proxy)."""

    async def aclose(self) -> None:  # pragma: no cover - optional hook
        return None
