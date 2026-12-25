"""From pulse waves to the numbers that separate one shared heartbeat from unrelated noise."""

import math
from dataclasses import dataclass
from itertools import combinations

import numpy as np
from scipy.signal import find_peaks

from .extraction import BAND, Pulses

WINDOWS = (10.0, 5.0, 2.5)  # seconds; the longest that fits a readable stretch is used
HOP = 2.5  # seconds between windows
_BPM_GRID = np.arange(BAND[0] * 60, BAND[1] * 60 + 0.5, 1.0)
_PEAK_WIDTH = 0.2  # Hz either side of the pulse counted as pulse: the resolution of 10 seconds

# The scalars a classifier learns from, in a fixed order.
FEATURES = ("coherence", "rate_spread", "beat_mismatch", "snr", "entropy", "variability")


@dataclass
class Measurement:
    """What the regions' waves have in common over a stretch of video."""

    bpm: float
    coherence: float  # mean in-phase correlation over region pairs, -1 to 1
    rate_spread: float  # BPM between the fastest and slowest region
    beat_mismatch: float  # difference of beat-to-beat intervals across regions, fraction of a beat
    # The next three describe the average of the regions' waves. Averaging strengthens a pulse
    # that all regions share and weakens rhythms that each has on its own.
    snr: float  # dB, pulse and first harmonic against the rest of the band
    entropy: float  # 0 for a pure tone, 1 for a flat spectrum
    variability: float  # ms, spread of beat-to-beat intervals
    region_bpm: np.ndarray  # (regions,), NaN where unreadable
    region_snr: np.ndarray
    correlation: np.ndarray  # (regions, regions), in-phase
    phase: np.ndarray  # (regions, regions), complex: phase difference at the pulse rate
    spectrum: np.ndarray  # (regions, len(bpm_grid())), each summing to 1

    @property
    def readable(self) -> np.ndarray:
        return np.isfinite(self.region_bpm)

    @property
    def lag_ms(self) -> np.ndarray:
        """(regions, regions), positive when the column's region beats later than the row's."""
        return np.angle(self.phase) / (2 * np.pi) * 60_000 / self.bpm

    def vector(self) -> np.ndarray:
        return np.array([getattr(self, name) for name in FEATURES])


def bpm_grid() -> np.ndarray:
    return _BPM_GRID


def windows(pulses: Pulses, method: str) -> list[np.ndarray]:
    """Cuts out overlapping windows in which at least two regions stay readable throughout.

    Regions that drop out during a window are blanked for all of it.
    """
    waves = pulses.waves[method]
    if not np.isfinite(waves).any():
        return []
    for seconds in WINDOWS:
        size, start, found = round(seconds * pulses.fs), 0, []
        last = waves.shape[1] - size
        while start <= last:
            cut = waves[:, start : start + size]
            whole = np.isfinite(cut).all(axis=1, keepdims=True)
            if whole.sum() < 2:
                start += round(0.25 * pulses.fs)
                continue
            found.append(np.where(whole, cut, np.nan))
            following = start + round(HOP * pulses.fs)
            start = last if start < last < following else following  # reach the very end
        if found:
            return found
    return []


def measure(pulses: Pulses, method: str) -> Measurement | None:
    """Typical measurement over all windows, or None when nothing can be compared."""
    found = [measure_window(w, pulses.fs) for w in windows(pulses, method)]
    if not found:
        return None
    typical = {name: float(np.median([getattr(m, name) for m in found])) for name in FEATURES}
    # Rates are read off the averaged spectrum, so they match the peaks a chart of it shows.
    spectrum = _over_windows(np.nanmean, [m.spectrum for m in found])
    region_bpm = np.array([_peak_bpm(s) if np.isfinite(s[0]) else np.nan for s in spectrum])
    return Measurement(
        **{**typical, "rate_spread": float(np.nanmax(region_bpm) - np.nanmin(region_bpm))},
        bpm=_peak_bpm(np.nanmean(spectrum, axis=0)),
        region_bpm=region_bpm,
        region_snr=_over_windows(np.nanmedian, [m.region_snr for m in found]),
        correlation=_over_windows(np.nanmedian, [m.correlation for m in found]),
        phase=_over_windows(np.nanmean, [m.phase for m in found]),
        spectrum=spectrum,
    )


def _over_windows(average, values: list[np.ndarray]) -> np.ndarray:
    """Averages over windows, leaving NaN where a region was never readable."""
    stacked = np.array(values)
    seen = np.isfinite(stacked).any(axis=0)
    result = np.full(seen.shape, np.nan, stacked.dtype)
    result[seen] = average(stacked[:, seen], axis=0)
    return result


def measure_window(window: np.ndarray, fs: float) -> Measurement:
    """Measures one window, (regions, samples), in which unreadable regions are NaN."""
    regions, samples = window.shape
    readable = np.flatnonzero(np.isfinite(window[:, 0]))
    spectrum = np.full((regions, len(_BPM_GRID)), np.nan)
    bpm, snr = (np.full(regions, np.nan) for _ in range(2))
    for r in readable:
        spectrum[r] = _spectrum(window[r], fs)
        bpm[r] = _peak_bpm(spectrum[r])
        snr[r] = _snr(spectrum[r], bpm[r])
    shared = _peak_bpm(np.nanmean(spectrum, axis=0))
    average = window[readable].mean(axis=0)
    average_spectrum = _spectrum(average, fs)

    correlation = np.full((regions, regions), np.nan)
    phase = np.full((regions, regions), np.nan, complex)
    whole = np.ix_(readable, readable)
    correlation[whole] = np.corrcoef(window[readable])
    # Each region's phase at the pulse rate; harmonics would bias a broadband phase.
    turn = np.exp(-2j * np.pi * shared / 60 * np.arange(samples) / fs) * np.hanning(samples)
    phasor = window[readable] @ turn
    phase[whole] = np.exp(1j * np.angle(np.outer(phasor, phasor.conj())))

    pairs = list(combinations(readable, 2))
    beats = {r: beat_times(window[r], fs, shared) for r in readable}
    gaps = np.diff(beat_times(average, fs, shared))
    return Measurement(
        bpm=shared,
        coherence=float(np.mean([correlation[pair] for pair in pairs])),
        rate_spread=float(np.ptp(bpm[readable])),
        beat_mismatch=float(np.median([_interval_mismatch(beats[a], beats[b]) for a, b in pairs])),
        snr=_snr(average_spectrum, _peak_bpm(average_spectrum)),
        entropy=_entropy(average, fs),
        variability=float(1000 * np.std(gaps)) if len(gaps) > 1 else 0.0,
        region_bpm=bpm,
        region_snr=snr,
        correlation=correlation,
        phase=phase,
        spectrum=spectrum,
    )


def beat_times(wave: np.ndarray, fs: float, bpm: float) -> np.ndarray:
    """Time of each beat in seconds, placed between frames by fitting a parabola to its peak."""
    peaks, _ = find_peaks(np.nan_to_num(wave, nan=-1e9), distance=0.6 * fs * 60 / bpm, height=0)
    left, mid, right = wave[peaks - 1], wave[peaks], wave[peaks + 1]
    inside = np.isfinite(left) & np.isfinite(right)  # a peak beside a gap is an artefact
    peaks, left, mid, right = (x[inside] for x in (peaks, left, mid, right))
    return (peaks + 0.5 * (left - right) / (left - 2 * mid + right)) / fs


def beat_offsets(beats_a: np.ndarray, beats_b: np.ndarray) -> np.ndarray:
    """For each beat in A, how far B's nearest beat is, as a fraction of B's cycle.

    0 means the beats coincide, positive means B is later; the range is -0.5 to 0.5.
    """
    if len(beats_b) < 2:
        return np.empty(0)
    after = np.searchsorted(beats_b, beats_a)
    inside = (after > 0) & (after < len(beats_b))
    start, end = beats_b[after[inside] - 1], beats_b[after[inside]]
    usable = end - start < 2 * np.median(np.diff(beats_b))  # skip gaps in the recording
    fraction = (beats_a[inside][usable] - start[usable]) / (end - start)[usable]
    return 0.5 - (fraction + 0.5) % 1


def _interval_mismatch(beats_a: np.ndarray, beats_b: np.ndarray) -> float:
    """How much two regions disagree about the time between beats, as a fraction of a beat."""
    if len(beats_a) < 3 or len(beats_b) < 3:
        return 1.0
    a, b = np.diff(beats_a), np.diff(beats_b)
    return float(np.mean(np.abs(a - np.interp(beats_a[1:], beats_b[1:], b))) / np.mean(a))


def _spectrum(wave: np.ndarray, fs: float) -> np.ndarray:
    """Power at each whole BPM, scaled to sum to 1."""
    size = 2 ** math.ceil(math.log2(max(len(wave), 60 * fs)))
    power = np.abs(np.fft.rfft(wave * np.hanning(len(wave)), size)) ** 2
    power = np.interp(_BPM_GRID, 60 * np.fft.rfftfreq(size, 1 / fs), power)
    return power / max(power.sum(), 1e-30)


def _peak_bpm(spectrum: np.ndarray) -> float:
    return float(_BPM_GRID[int(np.argmax(spectrum))])


def _snr(spectrum: np.ndarray, bpm: float) -> float:
    near = np.zeros(len(_BPM_GRID), bool)
    for harmonic in (1, 2):
        near |= np.abs(_BPM_GRID - harmonic * bpm) <= _PEAK_WIDTH * 60
    pulse, rest = spectrum[near].sum(), spectrum[~near].sum()
    return float(10 * np.log10(max(pulse, 1e-12) / max(rest, 1e-12)))


def _entropy(wave: np.ndarray, fs: float) -> float:
    """Spectral entropy on the window's natural frequency bins, without interpolation."""
    freq = np.fft.rfftfreq(len(wave), 1 / fs)
    power = np.abs(np.fft.rfft(wave * np.hanning(len(wave)))) ** 2
    share = power[(freq >= BAND[0]) & (freq <= BAND[1])]
    share = share / max(share.sum(), 1e-30)
    return float(-(share * np.log(share + 1e-30)).sum() / math.log(len(share)))
