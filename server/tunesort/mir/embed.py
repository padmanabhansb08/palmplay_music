"""MusiCNN (MSD) audio embeddings via ONNX Runtime on CPU.

Model: Essentia ``msd-musicnn-1.onnx`` (Pons & Serra, trained on the Million
Song Dataset), 3.2 MB, 200-dim penultimate-layer embeddings. The input mirrors
Essentia's ``TensorflowInputMusiCNN``: 16 kHz mono, 512-sample Hann frames,
256 hop, 96 Slaney mel bands up to 8 kHz on the magnitude spectrum, then
``log10(1 + 10000 * mel)``, cut into 187-frame patches (93-frame hop). Patch
embeddings are averaged and L2-normalized.
"""

from __future__ import annotations

import hashlib
import os
import urllib.request
from pathlib import Path

import numpy as np

MODEL_NAME = "msd-musicnn-1"
MODEL_VERSION = "musicnn-msd-1.0"
MODEL_URL = "https://essentia.upf.edu/models/feature-extractors/musicnn/msd-musicnn-1.onnx"
MODEL_SHA256 = "49668ffec47e52e94b96f45930bb46a28a1368d4bdfb5c05378fa834aca616e1"
EMBEDDING_DIM = 200
SAMPLE_RATE = 16000
PATCH_FRAMES = 187
PATCH_HOP = 93
N_MELS = 96


def model_path() -> Path:
    cache = Path(os.environ.get("TUNESORT_MODEL_DIR", Path.home() / ".cache" / "tunesort" / "models"))
    return cache / f"{MODEL_NAME}.onnx"


def ensure_model() -> Path:
    path = model_path()
    if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == MODEL_SHA256:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    urllib.request.urlretrieve(MODEL_URL, tmp)  # noqa: S310 - fixed https URL
    digest = hashlib.sha256(tmp.read_bytes()).hexdigest()
    if digest != MODEL_SHA256:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("model checksum mismatch")
    os.replace(tmp, path)
    return path


def musicnn_input(y: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Return ``[n_patches, 187, 96]`` log-mel patches for the ONNX model."""

    import librosa

    if sr != SAMPLE_RATE:
        y = librosa.resample(y, orig_sr=sr, target_sr=SAMPLE_RATE)
    spec = np.abs(librosa.stft(y, n_fft=512, hop_length=256, window="hann", center=False))
    mel_basis = librosa.filters.mel(sr=SAMPLE_RATE, n_fft=512, n_mels=N_MELS, fmin=0.0, fmax=8000.0,
                                    htk=False, norm="slaney")
    mel = np.log10(1.0 + 10000.0 * (mel_basis @ spec)).T.astype(np.float32)  # [frames, 96]
    if mel.shape[0] < PATCH_FRAMES:
        mel = np.pad(mel, ((0, PATCH_FRAMES - mel.shape[0]), (0, 0)))
    starts = range(0, mel.shape[0] - PATCH_FRAMES + 1, PATCH_HOP)
    return np.stack([mel[s : s + PATCH_FRAMES] for s in starts]).astype(np.float32)


class MusiCNNEmbedder:
    name = MODEL_NAME
    version = MODEL_VERSION
    dim = EMBEDDING_DIM

    def __init__(self, threads: int = 1) -> None:
        import onnxruntime as ort

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        self._session = ort.InferenceSession(str(ensure_model()), sess_options=opts,
                                             providers=["CPUExecutionProvider"])
        self._input = self._session.get_inputs()[0].name

    def embed(self, y: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
        patches = musicnn_input(y, sr)
        (emb,) = self._session.run(["embeddings"], {self._input: patches})
        vec = emb.mean(axis=0).astype(np.float32)
        norm = float(np.linalg.norm(vec))
        return vec / norm if norm > 0 else vec
