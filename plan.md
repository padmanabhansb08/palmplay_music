# PalmPlay + TuneSort — implementation plan

## Approach

PalmPlay (vanilla HTML/CSS/JS player) is deployed on Manus as a single container. A Python
3.11 FastAPI service serves the built frontend from `dist/` and every `/api/*` endpoint, so the
existing `/app`, `/app/explore`, … URL scheme from the old Vercel rewrites keeps working without
static rewrite rules. The managed MySQL database (TiDB) stores the catalog, the playlist
membership and the app's events; SQLite is used only for tests and offline runs.

The frontend's catalog base is `/api`. The server proxies JioSaavn (`https://saavn.sumit.co`)
through `sources/saavn.py`, keeping upstream response shapes so the player code is unchanged,
and ingests normalized song metadata in the background. `/api/songs/{id}/suggestions` is
never used.

## Project structure

| Path | Responsibility |
| --- | --- |
| `pamplay-frontend/` | Player UI; `lib/event-log.js` batches play/skip/complete/like to `POST /api/events` |
| `scripts/build.js` | Builds `dist/` (base `/app/`, minified JS/CSS, route manifest) |
| `server/tunesort/sources/` | `SourceAdapter` interface; `SaavnAdapter` (TTL cache, throttle, retry, normalization) |
| `server/tunesort/models.py` | `tracks`, `artists`, `albums`, `track_artists`, `playlists`, `playlist_tracks`, `events` |
| `server/tunesort/ingest.py` | Idempotent upserts of tracks and playlists (pseudo-users) |
| `server/tunesort/api/` | Catalog proxy and events routers |
| `server/tunesort/app.py` | App factory, health endpoints, frontend serving |
| `server/tunesort/cli.py` | `seed`: ingest Saavn playlists for mood/activity × language queries |
| `server/tests/` | pytest suite with mocked upstream |
| `Dockerfile` | Node stage builds frontend; Python 3.11 stage runs uvicorn on `$PORT` |

## Phases (demo and tests after each)

1. Hosting, Saavn adapter, catalog proxy, events table and logging (this phase).
2. MIR features (librosa) and audio embeddings from transient 160 kbps streams; only features are
   cached, audio is discarded. Vector index with hnswlib/FAISS.
3. Classifier: language as ground truth; weak mood/activity labels from playlist names/descriptions.
4. Content-based and collaborative recommenders (playlists as pseudo-users, implicit ALS).
5. User model from events and hybrid recommender (`GET /recommend`, `GET /tracks/{id}/similar`).
6. LightGBM LambdaMART ranker trained on events, evaluation table (Recall@K, NDCG@K, MAP,
   coverage, diversity), smart playlists and organizer routes.

Heavy ML phases may need a larger container tier; that is decided when Phase 2 starts.

Phase 2 decision: the container stays at its current size. Audio analysis runs as a resumable offline batch job (`python -m tunesort.cli analyze --limit N`, with dependencies in `server/requirements-analyze.txt`) on a dev machine or a temporary worker. Each track gets a 30 s middle clip decoded in memory by ffmpeg, which is discarded once the features and the embedding are computed. No audio is ever written to disk or served. Only the descriptors and the 200-d Essentia MusiCNN (msd-musicnn-1, ONNX) embedding are stored in `track_features`. `build-index` writes a mean-centred cosine hnswlib index to `server/data/index/`; it ships in the image and the server loads it at startup. The server needs only numpy and chroma-hnswlib, and measured RSS is about 100 MB, well inside 512 MB.

## Design

The existing PalmPlay visual identity is kept unchanged; this work adds no new UI surfaces in Phase 1.
