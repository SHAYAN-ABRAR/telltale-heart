"""Which small patches of skin beat with the rest of the face.

Three regions say whether there is one pulse. The map says where, so it also shows a fake that
changes only part of the face, such as the mouth.
"""

import numpy as np

from .extraction import Pulses, bandpass, even_out, pos

MIN_SEEN = 0.5  # share of the frames in which a patch has to be readable
MIN_SECONDS = 5.0  # of comparison; shorter waves can look alike by chance


def pulse_map(
    times: np.ndarray, colour: np.ndarray, zones: np.ndarray, pulses: Pulses
) -> np.ndarray:
    """For each patch, how closely its pulse follows that of the rest of the face, from -1 to 1.

    `colour` is (frames, patches, 3) mean RGB, with NaN wherever a patch could not be read, and
    `zones` names the region each patch is nearest to. A patch is only compared with the other
    regions: it shares even the noise of its own, so a match there would prove nothing. The better
    match counts, or one false region would darken the whole face.
    """
    match = np.full(colour.shape[1], np.nan)
    regions, t, fs = pulses.waves["pos"], pulses.t, pulses.fs
    seen = np.isfinite(colour).all(axis=2)
    usable = np.flatnonzero(seen.mean(axis=0) >= MIN_SEEN)
    if len(usable) == 0 or not np.isfinite(regions).any():
        return match
    even, there = np.empty((len(t), len(usable), 3)), np.empty((len(usable), len(t)), bool)
    for i, patch in enumerate(usable):
        frames = seen[:, patch]
        there[i] = np.interp(t, times, frames) > 0.5
        for c in range(3):
            even[:, i, c] = np.interp(t, times[frames], colour[frames, patch, c])
    waves = even_out(bandpass(pos(even, fs).T, fs), fs)
    against = _correlation(np.where(there, waves, np.nan), regions, MIN_SECONDS * fs)
    against[np.arange(len(usable)), zones[usable]] = np.nan
    match[usable] = np.fmax.reduce(against, axis=1)
    return match


def _correlation(a: np.ndarray, b: np.ndarray, least: float) -> np.ndarray:
    """Every wave in `a` against every wave in `b`, over the samples in which both are readable."""
    in_a, in_b = np.isfinite(a).astype(float), np.isfinite(b).astype(float)
    a, b = np.nan_to_num(a), np.nan_to_num(b)
    power = np.sqrt((a**2 @ in_b.T) * (in_a @ (b**2).T))
    enough = (in_a @ in_b.T >= least) & (power > 0)
    return np.divide(a @ b.T, power, out=np.full_like(power, np.nan), where=enough)
