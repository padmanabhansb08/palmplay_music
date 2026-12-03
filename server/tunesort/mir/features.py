"""Hand-crafted MIR descriptors computed with librosa on a mono clip."""

from __future__ import annotations

from typing import Any

import numpy as np

PITCH_CLASSES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
# Krumhansl-Kessler key profiles.
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


def estimate_key(chroma_mean: np.ndarray) -> tuple[str, str, float]:
    """Return ``(key, mode, strength)`` by correlating against rotated profiles."""

    best = ("C", "major", -1.0)
    chroma = np.asarray(chroma_mean, dtype=float)
    if not np.any(chroma):
        return ("C", "major", 0.0)
    for shift in range(12):
        for mode, profile in (("major", MAJOR_PROFILE), ("minor", MINOR_PROFILE)):
            r = float(np.corrcoef(chroma, np.roll(profile, shift))[0, 1])
            if r > best[2]:
                best = (PITCH_CLASSES[shift], mode, r)
    return best


def _stat(x: np.ndarray) -> dict[str, float]:
    return {"mean": round(float(np.mean(x)), 4), "std": round(float(np.std(x)), 4)}


def compute_features(y: np.ndarray, sr: int) -> dict[str, Any]:
    import librosa

    y = np.asarray(y, dtype=np.float32)
    rms_total = float(np.sqrt(np.mean(np.square(y))) + 1e-12)
    loudness_db = 20.0 * np.log10(rms_total)

    onset_env = librosa.onset.onset_strength(y=y, sr=sr)
    tempo, _ = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr)
    bpm = float(np.atleast_1d(tempo)[0])

    stft = np.abs(librosa.stft(y, n_fft=2048, hop_length=512))
    chroma = librosa.feature.chroma_stft(S=stft**2, sr=sr)
    chroma_mean = chroma.mean(axis=1)
    key, mode, strength = estimate_key(chroma_mean)

    mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=20)
    spectral = {
        "centroid_hz": _stat(librosa.feature.spectral_centroid(S=stft, sr=sr)[0]),
        "bandwidth_hz": _stat(librosa.feature.spectral_bandwidth(S=stft, sr=sr)[0]),
        "rolloff_hz": _stat(librosa.feature.spectral_rolloff(S=stft, sr=sr)[0]),
        "flatness": _stat(librosa.feature.spectral_flatness(S=stft)[0]),
        "contrast": _stat(librosa.feature.spectral_contrast(S=stft, sr=sr).mean(axis=0)),
        "zcr": _stat(librosa.feature.zero_crossing_rate(y)[0]),
        "onset_strength": _stat(onset_env),
    }
    return {
        "bpm": round(bpm, 2),
        "key": key,
        "mode": mode,
        "key_strength": round(strength, 4),
        "loudness_db": round(float(loudness_db), 2),
        "spectral": spectral,
        "mfcc_mean": [round(float(v), 4) for v in mfcc.mean(axis=1)],
        "chroma_mean": [round(float(v), 4) for v in chroma_mean],
    }
