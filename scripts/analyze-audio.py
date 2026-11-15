#!/usr/bin/env python3
"""Transient / beat analysis for an audio file.

Usage: python scripts/analyze-audio.py <audio> [out.json]

Outputs tempo, beat grid, downbeats, onsets classified by frequency band
(kick / snare / hat), and section boundaries, all in seconds.
"""
import json
import sys

import librosa
import numpy as np

HOP = 512


def band_onsets(S, sr, lo, hi, delta):
    """Onset times + strengths using spectral flux restricted to [lo, hi) Hz."""
    freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
    band = S[(freqs >= lo) & (freqs < hi)]
    env = librosa.onset.onset_strength(S=librosa.power_to_db(band), sr=sr, hop_length=HOP)
    env = env / (np.percentile(env, 99.5) or 1)
    frames = librosa.onset.onset_detect(
        onset_envelope=env, sr=sr, hop_length=HOP, delta=delta, wait=4, backtrack=False
    )
    # Keep only hits that stand out from their neighbourhood (drops bass-line/pad wobble).
    floor = np.median([env[f] for f in frames])
    frames = [f for f in frames if env[f] > floor * 1.25]
    times = librosa.frames_to_time(frames, sr=sr, hop_length=HOP)
    events = [{"t": round(float(t), 3), "strength": round(min(float(env[f]), 1.0), 3)} for t, f in zip(times, frames)]
    return events, env


def step_pattern(env, sr, downbeats, bar_len, steps=16):
    """Mean band envelope at each 16th-note step of the bar, normalised 0-1."""
    acc = np.zeros(steps)
    for db in downbeats:
        for i in range(steps):
            f = librosa.time_to_frames(db + i * bar_len / steps, sr=sr, hop_length=HOP)
            if f + 1 < len(env):
                acc[i] += env[f - 1:f + 2].max()
    acc /= acc.max() or 1
    return [round(float(v), 2) for v in acc]


def main():
    path = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else path.rsplit(".", 1)[0] + ".analysis.json"

    y, sr = librosa.load(path, sr=22050, mono=True)
    duration = len(y) / sr

    # Separate the percussive layer so pads/vocals don't smear transients.
    _, y_perc = librosa.effects.hpss(y, margin=3.0)

    onset_env = librosa.onset.onset_strength(y=y_perc, sr=sr, hop_length=HOP)
    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, hop_length=HOP)
    tempo = float(np.atleast_1d(tempo)[0])
    # Fold double-time: if the half tempo is about as periodic, it is the felt pulse.
    ac = librosa.autocorrelate(onset_env - onset_env.mean(), max_size=int(4 * sr / HOP))
    lag = lambda bpm: ac[int(round(60 / bpm * sr / HOP))]
    if tempo > 130 and lag(tempo / 2) > 0.9 * lag(tempo):
        tempo /= 2
        beat_frames = beat_frames[::2] if lag(tempo) else beat_frames
    beats = librosa.frames_to_time(beat_frames, sr=sr, hop_length=HOP)

    # Tempo candidates from the tempogram (half/double-time ambiguity is common).
    tg = librosa.feature.tempogram(onset_envelope=onset_env, sr=sr, hop_length=HOP)
    bpms = librosa.tempo_frequencies(tg.shape[0], sr=sr, hop_length=HOP)
    ac = tg.mean(axis=1)
    valid = (bpms > 50) & (bpms < 200)
    top = np.argsort(ac * valid)[::-1]
    candidates = []
    for i in top:
        b = float(bpms[i])
        if all(abs(b - c) / c > 0.04 for c in candidates):
            candidates.append(round(b, 1))
        if len(candidates) == 3:
            break

    # Downbeats: pick the 4/4 phase whose beats carry the most low-end energy.
    S = np.abs(librosa.stft(y_perc, n_fft=2048, hop_length=HOP)) ** 2
    freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
    low = S[freqs < 150].sum(axis=0)
    low_at_beats = low[np.minimum(beat_frames, len(low) - 1)]
    phase = int(np.argmax([low_at_beats[p::4].sum() for p in range(4)]))
    downbeats = beats[phase::4]

    kicks, kick_env = band_onsets(S, sr, 30, 120, delta=0.08)
    snares, snare_env = band_onsets(S, sr, 180, 2500, delta=0.08)
    hats, hat_env = band_onsets(S, sr, 6000, 11025, delta=0.06)
    bar_len = 240 / tempo
    pattern = {
        "kick": step_pattern(kick_env, sr, downbeats, bar_len),
        "snare": step_pattern(snare_env, sr, downbeats, bar_len),
        "hat": step_pattern(hat_env, sr, downbeats, bar_len),
    }
    full = librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr, hop_length=HOP, units="time")

    # Section boundaries: change points in per-bar low/mid/high energy (dB).
    freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
    S_full = np.abs(librosa.stft(y, n_fft=2048, hop_length=HOP)) ** 2
    bands = [(20, 150), (150, 2500), (5000, 11025)]
    db_frames = librosa.time_to_frames(downbeats, sr=sr, hop_length=HOP)
    edges_f = np.r_[0, db_frames, S_full.shape[1]]
    bar_db = np.array([
        [10 * np.log10(S_full[(freqs >= lo) & (freqs < hi), a:b].sum(0).mean() + 1e-10) for lo, hi in bands]
        for a, b in zip(edges_f[:-1], edges_f[1:]) if b > a
    ])
    bar_db -= bar_db.max(axis=0)
    W = 4  # bars compared on each side
    nov = np.zeros(len(bar_db))
    for i in range(W, len(bar_db) - 1):
        nov[i] = np.abs(np.median(bar_db[i:i + W], 0) - np.median(bar_db[i - W:i], 0)).sum()
    bar_starts = librosa.frames_to_time(edges_f[:-1], sr=sr, hop_length=HOP)
    bound_bars = []
    for i in np.argsort(nov)[::-1]:
        if nov[i] < 3.0:  # dB of summed band change
            break
        if all(abs(i - j) >= 8 for j in bound_bars):
            bound_bars.append(i)
    bound_times = [0.0] + sorted(round(float(bar_starts[i]), 2) for i in bound_bars)

    sections = []
    edges = bound_times + [duration]
    for a, b in zip(edges[:-1], edges[1:]):
        bars = (bar_starts >= a) & (bar_starts < b)
        lo, mid, hi = bar_db[bars].mean(axis=0)
        n_k = sum(1 for k in kicks if a <= k["t"] < b)
        sections.append({
            "start": round(a, 2), "end": round(b, 2), "bars": int(bars.sum()),
            "low_db": round(float(lo), 1), "mid_db": round(float(mid), 1), "high_db": round(float(hi), 1),
            "kicks_per_bar": round(n_k / max((b - a) / bar_len, 1e-6), 2),
        })

    result = {
        "file": path,
        "duration": round(duration, 2),
        "bpm": round(tempo, 2),
        "bpm_candidates": candidates,
        "beat_interval": round(60 / tempo, 4),
        "first_beat": round(float(beats[0]), 3) if len(beats) else None,
        "beats": [round(float(t), 3) for t in beats],
        "downbeats": [round(float(t), 3) for t in downbeats],
        "bar_length": round(bar_len, 4),
        "pattern_16th": pattern,
        "events": {"kick": kicks, "snare": snares, "hat": hats},
        "onsets": [round(float(t), 3) for t in full],
        "sections": sections,
    }
    with open(out, "w") as f:
        json.dump(result, f, indent=1)

    print(f"duration {duration:.1f}s  bpm {tempo:.2f}  candidates {candidates}")
    print(f"beats {len(beats)}  downbeats {len(downbeats)}  onsets {len(full)}")
    print(f"kick {len(kicks)}  snare {len(snares)}  hat {len(hats)}")
    for k, v in pattern.items():
        print(f"  {k:5s} " + " ".join("X" if x > 0.75 else "x" if x > 0.55 else "." for x in v))
    for s in sections:
        print(f"  section {s['start']:7.2f}-{s['end']:7.2f} ({s['bars']:3d} bars)  low {s['low_db']:5.1f} mid {s['mid_db']:5.1f} high {s['high_db']:5.1f} dB  kicks/bar {s['kicks_per_bar']}")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
