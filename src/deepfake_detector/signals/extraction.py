"""From skin colour over time to a pulse wave.

Waves point up when blood volume rises, so POS and CHROM can be compared directly.
"""

import math
from dataclasses import dataclass

import numpy as np
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, detrend, sosfiltfilt

BAND = (0.7, 4.0)  # Hz: 42 to 240 beats a minute
METHODS = ("pos", "chrom")

MAX_GAP = 0.4  # seconds of missing frames that interpolation may bridge
CUT = 0.08  # lasting change of colour that can only be a cut or an occlusion
MIN_RUN = 2.5  # seconds; shorter stretches hold too few beats for the filter to settle
MAX_FPS = 60.0  # nothing real is faster, and resampling to a false rate could fill the memory
FLAT = 2e-5  # relative colour change too small to be anything but rounding, as in a still picture
_PROJECTION_WINDOW = 1.6  # seconds, from the POS paper: at least one beat at 40 BPM
_LEVEL_WINDOW = 3.0  # seconds over which the wave's height is evened out
_X, _Y = np.array([0.0, 1, -1]), np.array([-2.0, 1, 1])  # how POS mixes red, green and blue


@dataclass
class Pulses:
    """Evenly sampled pulse waves. Regions run along the first axis."""

    t: np.ndarray
    fs: float
    waves: dict[str, np.ndarray]  # method -> (regions, samples), NaN where unreadable
    noise: np.ndarray  # per region: pulse-band noise as a fraction of skin brightness
    light: np.ndarray  # per region: how much more brightness swings than the pulse wave does


def bandpass(x: np.ndarray, fs: float) -> np.ndarray:
    """Zero-phase Butterworth filter that keeps only heart-rate frequencies."""
    sos = butter(2, BAND, "bandpass", fs=fs, output="sos")
    return sosfiltfilt(sos, detrend(x), padlen=min(x.shape[-1] - 1, round(2 * fs)))


def pos(rgb: np.ndarray, fs: float) -> np.ndarray:
    """Plane-orthogonal-to-skin pulse (Wang et al. 2017). `rgb` is (frames, ..., 3).

    In short windows the paper divides the colour by its mean and adds two mixes of the channels,
    X and Y, in the ratio that cancels changes of light. Then it averages the overlapping windows.
    Running sums give the same result fast enough for a whole face of traces at once.
    """
    n = math.ceil(_PROJECTION_WINDOW * fs)
    rgb = rgb / rgb.mean(axis=0)  # numbers near 1 keep the running sums exact
    mean = _sums(rgb, n) / n
    products = _sums(rgb[..., None] * rgb[..., None, :], n) / n
    covariance = products / (mean[..., None] * mean[..., None, :]) - 1
    x, y = (np.sqrt(np.maximum(mix @ covariance @ mix, 0)) for mix in (_X, _Y))
    weights = (_X + _ratio(x, y)[..., None] * _Y) / mean  # of each channel, in every window
    around = [(n - 1, n - 1)] + [(0, 0)] * (rgb.ndim - 1)
    total = (rgb * _sums(np.pad(weights, around), n)).sum(axis=-1)
    windows = _sums(np.pad(np.ones(len(mean)), n - 1), n)  # that hold each frame
    return -(total.T / windows).T


def chrom(rgb: np.ndarray, fs: float) -> np.ndarray:
    """Chrominance pulse (de Haan & Jeanne 2013). `rgb` is (frames, 3).

    The paper filters each short window; filtering the whole trace once avoids their edge ripples.
    """
    n = 2 * math.ceil(_PROJECTION_WINDOW * fs / 2)
    r, g, b = (rgb / uniform_filter1d(rgb, n, axis=0, mode="nearest")).T
    x = bandpass(3 * r - 2 * g, fs)
    y = bandpass(1.5 * r + g - 1.5 * b, fs)
    return x - _ratio(_local_level(x, n), _local_level(y, n)) * y


def extract_pulses(times: np.ndarray, colour: np.ndarray) -> Pulses:
    """Pulse waves for each region.

    `times` are the real capture times in seconds, which may be uneven. `colour` is
    (frames, regions, 3) mean RGB, with NaN wherever a region could not be read.
    """
    fs = min(1 / float(np.median(np.diff(times))), MAX_FPS)
    t = np.arange(times[0], times[-1] + 0.5 / fs, 1 / fs)
    regions = colour.shape[1]
    waves = {m: np.full((regions, len(t)), np.nan) for m in METHODS}
    noise, light = np.full(regions, np.nan), np.full(regions, np.nan)
    if fs < 2.2 * BAND[1]:  # too few frames to represent the pulse band at all
        return Pulses(t, fs, waves, noise, light)
    for region in range(regions):
        floors, swings = [], []
        for seen, rgb in _runs(times, colour[:, region]):
            inside = (t >= seen[0]) & (t <= seen[-1])
            even = np.stack([np.interp(t[inside], seen, channel) for channel in rgb.T], axis=1)
            raw = {"pos": pos(even, fs), "chrom": chrom(even, fs)}
            for method, wave in raw.items():
                wave = bandpass(wave, fs)
                if wave.std() > FLAT:
                    waves[method][region, inside] = even_out(wave, fs)
                    if method == "pos":
                        brightness = (even / even.mean(axis=0)).mean(axis=1)
                        swings.append(bandpass(brightness, fs).std() / wave.std())
            floors.append(_noise_floor(raw["pos"], fs))
        if floors:
            noise[region] = np.median(floors)
        if swings:
            light[region] = np.median(swings)
    return Pulses(t, fs, waves, noise, light)


def _runs(times: np.ndarray, rgb: np.ndarray):
    """Splits one region's trace wherever the skin disappears for long or changes abruptly."""
    visible = np.isfinite(rgb).all(axis=1)
    times, rgb = times[visible], rgb[visible]
    if len(times) < 2:
        return
    lost = np.flatnonzero(np.diff(times) > MAX_GAP) + 1
    breaks = np.union1d(lost, _cuts(rgb, round(0.4 / np.median(np.diff(times)))))
    for part in np.split(np.arange(len(times)), breaks):
        if times[part[-1]] - times[part[0]] >= MIN_RUN:
            yield times[part], rgb[part]


def _cuts(rgb: np.ndarray, n: int) -> np.ndarray:
    """Frames at which the colour settles at a new level.

    Comparing the averages of `n` frames before and after sees past lamp flicker, which can
    change single frames by more than a cut does.
    """
    total = np.vstack([np.zeros(3), np.cumsum(rgb, axis=0)])
    i = np.arange(1, len(rgb))
    start, end = np.maximum(i - n, 0), np.minimum(i + n, len(rgb))
    before = (total[i] - total[start]) / (i - start)[:, None]
    after = (total[end] - total[i]) / (end - i)[:, None]
    step = np.abs(after / np.maximum(before, 1) - 1).max(axis=1)
    return i[(step > CUT) & (step == maximum_filter1d(step, 2 * n + 1))]


def even_out(wave: np.ndarray, fs: float) -> np.ndarray:
    """Sliding-window normalisation, so one jolt cannot outweigh every quiet beat.

    Stretches in which the picture is frozen are left blank.
    """
    level = _local_level(wave, round(_LEVEL_WINDOW * fs))
    least = 0.1 * wave.std(axis=-1, keepdims=True)
    return np.where(level > FLAT, wave / np.maximum(level, least), np.nan)


def _local_level(wave: np.ndarray, size: int) -> np.ndarray:
    power = uniform_filter1d(wave**2, size, mode="nearest")
    return np.sqrt(np.maximum(power, 0))  # its running sum can end up just below zero


def _noise_floor(wave: np.ndarray, fs: float) -> float:
    """Estimates pulse-band noise from the energy above it, where no heartbeat reaches.

    The median ignores the sharp lines that video codecs leave by coding alternate frames
    differently. For noise, a spectrum's mean is its median divided by ln 2.
    """
    freq = np.fft.rfftfreq(len(wave), 1 / fs)
    power = np.abs(np.fft.rfft(wave * np.hanning(len(wave)))) ** 2
    above = freq > BAND[1] + 1
    if above.sum() < 5:
        return math.nan  # frame rate too low to see past the pulse band
    average = np.median(power[above]) / math.log(2)
    density = average * 2 / (fs * (np.hanning(len(wave)) ** 2).sum())
    return math.sqrt(density * (BAND[1] - BAND[0]))


def _sums(x: np.ndarray, n: int) -> np.ndarray:
    """Sums over every run of `n` frames."""
    total = np.cumsum(np.concatenate([np.zeros_like(x[:1]), x]), axis=0)
    return total[n:] - total[:-n]


def _ratio(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return np.divide(a, b, out=np.zeros_like(a), where=b > 1e-12)
