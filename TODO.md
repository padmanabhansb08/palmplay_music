# TODO

## Phase 1 — Manus deployment, Saavn source, events

- [x] Deploy PalmPlay on Manus with the Manus server enabled so the full player works (frontend served at `/app`, catalog through `/api`).

- [x] `sources/saavn.py` adapter with caching, throttling and retry, plus a `SourceAdapter` interface so other sources can be added later. Endpoints: /api/search/songs, /api/songs?ids=, /api/albums, /api/artists/{id}[/songs], /api/playlists, /api/search/playlists. Do NOT rely on /api/songs/{id}/suggestions.

- [x] Ingest song metadata (language, year, label, playCount, duration, artists with roles, album), the 160kbps stream URL for audio analysis, and playlist membership. Decode HTML entities, dedupe artists by id, fall back to `year` when `releaseDate` is null.

- [x] Log the app's own play/skip/like events in an `events` table (`POST /events`); they are the only source of real user-preference and ranker-training data.

- [ ] Publish the checkpoint.

## Phase 2 — MIR features and embeddings

- [x] Bulk upserts (500 rows per transaction); re-seed to at least 100 playlists (120 playlists in 184.5 s).
- [x] Resumable offline `tunesort.cli analyze --limit N`: 30 s middle clip decoded in memory and discarded immediately, never persisted or served.
- [x] `track_features` table keyed by song id: BPM, key/mode, loudness, spectral stats, MFCC/chroma means, embedding, model name/version/dim.
- [x] Essentia MusiCNN (msd-musicnn-1, ONNX, 200-d) CPU embeddings; hnswlib index file built from stored vectors, loaded at server start, fits in 512 MB.
- [x] `GET /tracks`, `GET /tracks/{id}/similar`, `/api/health/memory`.
- [x] HTML entities decoded at API output; innerHTML sinks escape catalog text.
- [x] Phase 2 demo: 300+ tracks analyzed, similar results for 3 seeds, per-track time, index memory, full test suite including Playwright e2e.
- [ ] Later: dedupe the same song across multiple Saavn ids (e.g. "Aaj Ki Raat" and "Aaj Ki Raat (From \"Stree 2\")") in recommendation results.

## Phase 3 — Classifier

- [ ] Use the `language` field as a ground-truth label for the classifier; derive weak mood/activity labels from playlist names/descriptions.

## Phase 4 — Content and collaborative recommenders

- [ ] Treat playlists as pseudo-users to build the interaction matrix for collaborative filtering; content-based similarity (`GET /tracks/{id}/similar`).

## Phase 5 — User model and hybrid

- [ ] User model from events; hybrid recommender `GET /recommend?user=&context=`.

## Phase 6 — Ranker, evaluation, organizer

- [ ] LightGBM ranker trained on events; evaluation table (Recall@K, NDCG@K, MAP, coverage, diversity); seeded randomness.

- [ ] Organizer and API routes: `POST /scan`, `GET /tracks`, `GET /playlists/smart`, `POST /organize/dry-run`, `POST /organize/apply`, `GET /health/library`; README with architecture diagram; seed/demo script.

