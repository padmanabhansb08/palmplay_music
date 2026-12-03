"""Cosine hnswlib index over track embeddings (server-side, numpy + hnswlib only)."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

DEFAULT_INDEX_DIR = Path(__file__).resolve().parents[2] / "data" / "index"


@dataclass
class IndexMeta:
    model_name: str
    model_version: str
    dim: int
    count: int
    ids: list[str]
    # MusiCNN embeddings are almost all non-negative, so raw cosine similarity sits around
    # 0.98 for any pair of songs. We subtract the corpus mean before indexing so the scores
    # spread out. The mean is stored so that new query vectors get the same transform.
    centered: bool = False
    mean: list[float] = field(default_factory=list)


def _path(base: Path, suffix: str) -> Path:
    """Append a suffix; model versions like "x-1.0" contain dots, so with_suffix() would truncate them."""
    return base.parent / f"{base.name}{suffix}"


class VectorIndex:
    def __init__(self, index, meta: IndexMeta) -> None:
        self._index = index
        self.meta = meta
        self._label_of = {tid: i for i, tid in enumerate(meta.ids)}

    @classmethod
    def build(cls, ids: list[str], vectors: np.ndarray, model_name: str, model_version: str,
              m: int = 16, ef_construction: int = 200, seed: int = 42, center: bool = True) -> "VectorIndex":
        import hnswlib

        vectors = np.asarray(vectors, dtype=np.float32)
        if vectors.ndim != 2 or len(ids) != vectors.shape[0] or not ids:
            raise ValueError("ids and vectors must be non-empty and aligned")
        mean = vectors.mean(axis=0) if center and len(ids) > 1 else np.zeros(vectors.shape[1], np.float32)
        vectors = vectors - mean
        index = hnswlib.Index(space="cosine", dim=vectors.shape[1])
        index.init_index(max_elements=len(ids), ef_construction=ef_construction, M=m, random_seed=seed)
        index.add_items(vectors, np.arange(len(ids)))
        index.set_ef(max(64, min(400, len(ids))))
        meta = IndexMeta(model_name, model_version, int(vectors.shape[1]), len(ids), list(ids),
                         centered=bool(center and len(ids) > 1), mean=[round(float(x), 7) for x in mean])
        return cls(index, meta)

    def transform(self, vector: np.ndarray) -> np.ndarray:
        """Apply the index's centering to an external (raw model output) vector."""
        v = np.asarray(vector, dtype=np.float32)
        return v - np.asarray(self.meta.mean, dtype=np.float32) if self.meta.centered else v

    def save(self, directory: Path = DEFAULT_INDEX_DIR) -> Path:
        directory.mkdir(parents=True, exist_ok=True)
        base = directory / self.meta.model_version
        tmp_bin, tmp_json = _path(base, ".hnsw.tmp"), _path(base, ".json.tmp")
        self._index.save_index(str(tmp_bin))
        tmp_json.write_text(json.dumps(self.meta.__dict__))
        os.replace(tmp_bin, _path(base, ".hnsw"))
        os.replace(tmp_json, _path(base, ".json"))
        return _path(base, ".hnsw")

    @classmethod
    def load(cls, model_version: str, directory: Path = DEFAULT_INDEX_DIR) -> "VectorIndex | None":
        import hnswlib

        base = directory / model_version
        if not _path(base, ".hnsw").is_file() or not _path(base, ".json").is_file():
            return None
        meta = IndexMeta(**json.loads(_path(base, ".json").read_text()))
        index = hnswlib.Index(space="cosine", dim=meta.dim)
        index.load_index(str(_path(base, ".hnsw")), max_elements=meta.count)
        index.set_ef(max(64, min(400, meta.count)))
        return cls(index, meta)

    def __contains__(self, track_id: str) -> bool:
        return track_id in self._label_of

    def similar(self, track_id: str, k: int = 10) -> list[tuple[str, float]]:
        """Nearest neighbours of an indexed track as ``(track_id, cosine similarity)``."""

        label = self._label_of[track_id]
        vector = self._index.get_items([label])
        k_eff = min(k + 1, self.meta.count)
        labels, distances = self._index.knn_query(vector, k=k_eff)
        out = []
        for lab, dist in zip(labels[0], distances[0]):
            if int(lab) == label:
                continue
            out.append((self.meta.ids[int(lab)], round(1.0 - float(dist), 4)))
        return out[:k]
