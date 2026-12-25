"""Signal processing, checked against traces whose pulse is known exactly."""

import math

import numpy as np
import pytest
from synthetic_face import PULSE_RGB, heartbeat

from deepfake_detector.signals.extraction import bandpass, chrom, extract_pulses, pos
from deepfake_detector.signals.features import beat_offsets, beat_times, measure
from deepfake_detector.signals.pulse_map import pulse_map

FS = 30.0
SKIN = np.array([170.0, 120.0, 95.0])
T = np.arange(0, 20, 1 / FS)


def skin_trace(pulse, t=T, amplitude=0.008, noise=0.02, light=0.0, seed=1):
    """Mean skin colour over time: skin x light x absorption, plus residual sensor noise."""
    rng = np.random.default_rng(seed)
    colour = SKIN * (1 + light + 0 * t)[:, None] * (1 - amplitude * np.outer(pulse, PULSE_RGB))
    return colour + rng.normal(0, noise, colour.shape)


def beat(bpm=72, seed=0, delay=0.0, t=T):
    return heartbeat(t, bpm, np.random.default_rng(seed), delay)


def dominant_bpm(x, fs=FS):
    freq = np.fft.rfftfreq(8192, 1 / fs)
    power = np.abs(np.fft.rfft(x * np.hanning(len(x)), 8192)) ** 2
    return 60 * freq[np.argmax(power)]


@pytest.mark.parametrize("method", [pos, chrom])
@pytest.mark.parametrize("bpm", [48, 72, 110, 165])
def test_methods_recover_the_heart_rate(method, bpm):
    wave = bandpass(method(skin_trace(beat(bpm)), FS), FS)
    assert dominant_bpm(wave) == pytest.approx(bpm, abs=3)


def test_pos_gives_what_the_paper_describes_for_many_traces_at_once():
    flicker = 0.02 * np.sin(2 * np.pi * 1.9 * T)
    colour = np.stack([skin_trace(beat(b), light=flicker, seed=b) for b in (58, 96)], axis=1)
    n = math.ceil(1.6 * FS)
    expected, count = np.zeros(colour.shape[:2]), np.zeros((len(T), 1))
    for window in (slice(start, start + n) for start in range(len(T) - n + 1)):
        r, g, b = np.moveaxis(colour[window] / colour[window].mean(axis=0), 2, 0)
        x, y = g - b, g + b - 2 * r
        h = x + x.std(axis=0) / y.std(axis=0) * y
        expected[window] += h - h.mean(axis=0)
        count[window] += 1
    assert np.allclose(pos(colour, FS), -expected / count, rtol=0, atol=1e-8)  # waves reach 1e-3


@pytest.mark.parametrize("method", [pos, chrom])
def test_wave_rises_when_blood_volume_rises(method):
    pulse = beat()
    wave = bandpass(method(skin_trace(pulse), FS), FS)
    assert np.corrcoef(wave, bandpass(pulse, FS))[0, 1] > 0.9


@pytest.mark.parametrize("method", [pos, chrom])
def test_lamp_flicker_is_rejected_where_plain_green_is_fooled(method):
    flicker = 0.02 * np.sin(2 * np.pi * 1.9 * T)  # 114 BPM, and stronger than the pulse
    colour = skin_trace(beat(66), light=flicker)
    assert dominant_bpm(bandpass(-colour[:, 1], FS)) == pytest.approx(114, abs=3)
    assert dominant_bpm(bandpass(method(colour, FS), FS)) == pytest.approx(66, abs=3)


def test_bandpass_adds_no_delay_and_removes_out_of_band_energy():
    inside = np.sin(2 * np.pi * 1.5 * T)
    outside = 3 * np.sin(2 * np.pi * 0.15 * T) + 3 * np.sin(2 * np.pi * 9 * T)
    middle = slice(90, -90)
    filtered = bandpass(inside + outside, FS)
    assert np.corrcoef(filtered[middle], inside[middle])[0, 1] > 0.99


def test_uneven_webcam_timestamps_do_not_shift_the_heart_rate():
    rng = np.random.default_rng(3)
    times = np.cumsum(rng.choice([1 / 30, 1 / 30, 2 / 30], 500))  # a third of frames dropped
    colour = np.stack([skin_trace(beat(80, t=times), times)] * 3, axis=1)
    pulses = extract_pulses(times, colour)
    assert measure(pulses, "pos").bpm == pytest.approx(80, abs=3)


def test_a_long_gap_and_a_scene_cut_are_left_blank_and_the_rest_still_reads():
    colour = np.stack([skin_trace(beat(), seed=s) for s in range(3)], axis=1)
    colour[210:270] = np.nan  # face lost for two seconds
    colour[420:] *= 1.4  # hard cut to a brighter shot
    pulses = extract_pulses(T, colour)
    wave = pulses.waves["pos"][0]
    assert np.isnan(wave[215:265]).all()
    assert np.isfinite(wave[30:200]).all()
    assert np.nanmax(np.abs(wave)) < 6, "the cut must not leave a spike"
    assert measure(pulses, "pos").bpm == pytest.approx(72, abs=4)


def test_mains_flicker_is_not_mistaken_for_cuts():
    """Lamps flicker at 100 or 120 Hz. Cameras see that as a fast ripple of several percent."""
    ripple = 0.08 * np.sin(2 * np.pi * 10.02 * T)
    colour = np.stack([skin_trace(beat(), seed=s, light=ripple) for s in range(3)], axis=1)
    pulses = extract_pulses(T, colour)
    assert np.isfinite(pulses.waves["pos"][:, 30:-30]).all()
    assert measure(pulses, "pos").bpm == pytest.approx(72, abs=3)


def test_a_pulse_made_by_flickering_light_is_told_from_a_heartbeat():
    """Codecs keep brightness better than colour, so POS and CHROM can't fully cancel the light."""
    flicker = np.sin(2 * np.pi * 1.5 * T)
    # Each channel's swing as measured in an H.264 clip whose lamp varied by 1 %.
    encoded = SKIN * (1 + np.outer(flicker, (0.0098, 0.0106, 0.0111)))
    noise = np.random.default_rng(2).normal(0, 0.05, (3, len(T), 3))
    lamp = extract_pulses(T, np.stack([encoded + n for n in noise], axis=1))
    heart = extract_pulses(T, np.stack([skin_trace(beat(), seed=s) for s in range(3)], axis=1))
    assert measure(lamp, "pos").coherence > 0.4, "it does look like a shared pulse"
    assert lamp.light.min() > 6 > 2 > heart.light.max()


def test_clear_rhythms_that_differ_do_not_count_as_one_strong_pulse():
    colour = np.stack([skin_trace(beat(b, seed=b), seed=b) for b in (58, 79, 106)], axis=1)
    result = measure(extract_pulses(T, colour), "pos")
    assert result.region_snr.min() > 3 > result.snr


def test_shared_pulse_reads_as_coherent_and_unrelated_noise_does_not():
    shared = np.stack(
        [skin_trace(beat(delay=d), seed=s) for s, d in enumerate((0, 0.012, 0.015))], 1
    )
    rng = np.random.default_rng(5)
    unrelated = np.stack(
        [skin_trace(bandpass(rng.normal(size=len(T)), FS) * 0.8, seed=s) for s in range(3)], 1
    )
    real, fake = (measure(extract_pulses(T, c), "pos") for c in (shared, unrelated))
    assert real.coherence > 0.85 > 0.4 > fake.coherence
    assert real.rate_spread < 4 < fake.rate_spread
    assert real.beat_mismatch < 0.08 < fake.beat_mismatch
    assert real.snr > 3 > 0 > fake.snr
    assert real.entropy < fake.entropy


def test_phase_lag_between_regions_is_measured_in_milliseconds():
    delays = (0.0, 0.1, 0.0)
    colour = np.stack([skin_trace(beat(delay=d), seed=s) for s, d in enumerate(delays)], axis=1)
    result = measure(extract_pulses(T, colour), "pos")
    assert result.lag_ms[0, 1] == pytest.approx(100, abs=15)
    assert result.lag_ms[0, 2] == pytest.approx(0, abs=15)


def test_beat_offsets_say_which_region_beats_later():
    first = bandpass(beat(60), FS)
    second = bandpass(beat(60, delay=0.1), FS)
    offsets = beat_offsets(beat_times(first, FS, 60), beat_times(second, FS, 60))
    assert len(offsets) > 15
    assert np.median(offsets) == pytest.approx(0.1, abs=0.02)


def test_a_region_that_is_never_visible_is_ignored():
    colour = np.stack([skin_trace(beat(), seed=s) for s in range(3)], axis=1)
    colour[:, 2] = np.nan
    result = measure(extract_pulses(T, colour), "pos")
    assert result.readable.tolist() == [True, True, False]
    assert result.coherence > 0.8


def test_nothing_readable_gives_no_measurement():
    assert measure(extract_pulses(T, np.full((len(T), 3, 3), np.nan)), "pos") is None
    blink_of_an_eye = skin_trace(beat())[:20, None].repeat(3, axis=1)
    assert measure(extract_pulses(T[:20], blink_of_an_eye), "pos") is None


def test_a_false_frame_rate_does_not_fill_the_memory():
    """A client could claim a million frames a second and then a pause."""
    times = np.append(np.arange(21) * 1e-6, 20.0)
    assert extract_pulses(times, np.ones((22, 3, 3))).waves["pos"].shape == (3, 1201)


def test_a_frozen_picture_has_nothing_to_read():
    """Rounding noise must not pass as a pulse that every region happens to share."""
    colour = np.tile(SKIN, (len(T), 3, 1))
    assert measure(extract_pulses(T, colour), "pos") is None
    assert measure(extract_pulses(T, colour), "chrom") is None


ZONES = np.repeat([0, 1, 2], 6)  # six patches in each region


def map_of(patch_pulses, region_pulses, seen=True):
    """The pulse map of patches and regions that carry these pulses."""
    regions = np.stack([skin_trace(p, seed=s) for s, p in enumerate(region_pulses)], axis=1)
    patches = np.stack(
        [skin_trace(p, noise=0.05, seed=9 + s) for s, p in enumerate(patch_pulses)], axis=1
    )
    patches = np.where(np.atleast_3d(seen), patches, np.nan)
    return pulse_map(T, patches, ZONES, extract_pulses(T, regions))


def test_the_map_lights_up_only_where_the_shared_pulse_is():
    shared, nothing = beat(72), np.zeros(len(T))
    match = map_of([shared] * 14 + [nothing] * 4, [shared] * 3)
    assert match[:14].min() > 0.6 > 0.3 > match[14:].max()


def test_a_patch_that_only_follows_its_own_region_stays_dark():
    """As on a deepfake: a patch shares everything with the region it lies in, also the noise."""
    pulses = [beat(b, seed=b) for b in (58, 79, 106)]
    assert map_of([pulses[z] for z in ZONES], pulses).max() < 0.3


def test_one_region_out_of_step_is_the_only_dark_one():
    shared, own = beat(72), beat(95, seed=4)
    match = map_of([own if z == 1 else shared for z in ZONES], [shared, own, shared])
    assert match[ZONES != 1].min() > 0.6 > 0.3 > match[ZONES == 1].max()


def test_the_map_skips_moments_without_a_patch_and_patches_hardly_ever_seen():
    seen = np.ones((len(T), len(ZONES)), bool)
    seen[200:260, 3] = False
    seen[100:, 5] = False
    match = map_of([beat()] * len(ZONES), [beat()] * 3, seen)
    assert match[3] > 0.6
    assert np.isnan(match[5]) and np.isfinite(np.delete(match, 5)).all()


def test_the_map_of_a_picture_that_never_changes_is_dark():
    still = np.tile(SKIN, (len(T), len(ZONES), 1))
    match = pulse_map(T, still, ZONES, extract_pulses(T, still[:, :3]))
    assert not (match > 0).any()
