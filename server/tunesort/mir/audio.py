"""Transient audio access for analysis.

ffmpeg seeks inside the remote 160 kbps stream over HTTP range requests and
decodes a single 30 s window straight to a stdout pipe as mono float32 PCM.
Nothing touches the disk, and the returned array is discarded by the caller
as soon as features are computed. Audio is never stored or served.
"""

from __future__ import annotations

import shutil
import subprocess

import numpy as np

SAMPLE_RATE = 16000
CLIP_SECONDS = 30.0


class ClipError(RuntimeError):
    pass


def clip_window(duration_s: float | None, clip_s: float = CLIP_SECONDS) -> tuple[float, float]:
    """Centre a ``clip_s`` window in the track (whole track if it is shorter)."""

    if not duration_s or duration_s <= clip_s:
        return 0.0, float(duration_s or clip_s)
    start = max(0.0, duration_s / 2.0 - clip_s / 2.0)
    return round(start, 2), clip_s


def fetch_clip(
    url: str,
    duration_s: float | None,
    clip_s: float = CLIP_SECONDS,
    sr: int = SAMPLE_RATE,
    timeout_s: float = 60.0,
) -> tuple[np.ndarray, float]:
    """Return ``(samples, start_s)`` for the middle ``clip_s`` seconds of ``url``."""

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise ClipError("ffmpeg not installed")
    start, length = clip_window(duration_s, clip_s)
    cmd = [
        ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error",
        "-rw_timeout", "20000000",
        "-ss", f"{start}", "-t", f"{length}",
        "-i", url,
        "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "pipe:1",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout_s, check=False)
    except subprocess.TimeoutExpired as exc:
        raise ClipError("clip download timed out") from exc
    if proc.returncode != 0:
        raise ClipError((proc.stderr.decode(errors="ignore").strip().splitlines() or ["ffmpeg failed"])[-1][:200])
    samples = np.frombuffer(proc.stdout, dtype=np.float32).copy()
    if samples.size < sr * 3:
        raise ClipError("clip too short")
    return samples, start
