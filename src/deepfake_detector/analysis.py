"""Joins the layers: frames to samples, samples to pulses, pulses to a verdict.

Uploads, the webcam and the command line all go through `build_report`.
"""

import math
from collections import Counter
from collections.abc import Iterator, Sequence
from contextlib import closing
from dataclasses import dataclass
from itertools import combinations
from pathlib import Path

import numpy as np

from .inference import scoring
from .inference.classifier import Windows
from .inference.scoring import Issue
from .signals.extraction import METHODS, Pulses, extract_pulses
from .signals.features import Measurement, beat_offsets, beat_times, bpm_grid, measure
from .signals.pulse_map import pulse_map
from .vision.face import (
    COVERED,
    MOUTH_PATCHES,
    OK,
    PATCH_ZONES,
    REGIONS,
    SMALL,
    TURNED,
    FaceReader,
    Sample,
)
from .vision.video import Video, VideoInfo

MIN_SECONDS = 5.0  # of readable face: about five heartbeats at a resting rate
GOOD_SECONDS = 10.0
MAX_FACE_SECONDS = 60.0  # more footage barely sharpens the reading, and costs time
MIN_FPS = 10.0  # the pulse band ends at 4 Hz and needs room above it
GOOD_FPS = 15.0  # below this, too little above the pulse band is left to judge the noise by


@dataclass(frozen=True)
class Quality:
    """What decides whether a recording can show a pulse: as measured, or as limits."""

    noise: float  # in the pulse band, as a fraction of skin brightness
    speed: float  # of the head, in face widths a second
    bits_per_pixel: float  # how much detail the encoder kept
    still: float  # share of the picture that is exactly the same from one frame to the next
    light: float  # how much more the light on the face swings than the pulse wave does


# Within the first four limits even a pulse a third as strong as usual was nearly always found, so
# only here does a missing pulse mean something. `still` finds video that was compressed before and
# then saved again at a high bitrate: a camera's grain never stands still. Beyond the last limit,
# what looks like a pulse may be the light: codecs keep brightness better than colour, and then POS
# and CHROM can't fully cancel it. The README has the measurements.
LIMITS = Quality(noise=0.0004, speed=0.1, bits_per_pixel=2.0, still=0.45, light=4.0)

# A light of the pulse map is on where the pulse matches that of the rest of the face this well.
# Only 0.6 % of the patches got this far when they were compared with the pulse of another person.
MATCH = 0.35


def analyse_video(path: str | Path, model=None) -> Iterator[dict]:
    """Yields progress events while reading the file, then one report event."""
    samples: list[Sample] = []
    with closing(read_samples(path)) as frames:
        for sample, video in frames:
            samples.append(sample)
            if len(samples) % 8 == 1:
                yield {"type": "progress", "seconds": round(sample.t, 2), "total": video.seconds}
    report = build_report(samples, video, model)
    report["track"] = [track_point(s) for s in samples]
    yield {"type": "report", **report}


def read_samples(path: str | Path) -> Iterator[tuple[Sample, VideoInfo]]:
    """Reads the face frame by frame, up to as much of it as the analysis can use."""
    with Video(path) as video, FaceReader() as reader:
        face_seconds, last = 0.0, None
        for t, frame in video:
            sample = reader.read(t, frame)
            if last is not None and sample.states.count(OK) >= 2:
                face_seconds += t - last
            last = t
            yield sample, video.info
            if face_seconds >= MAX_FACE_SECONDS:
                video.info.cut = True
                return


def track_point(sample: Sample) -> dict:
    """What the picture overlay needs to know about one frame."""
    return {
        "t": round(sample.t, 4),
        "states": list(sample.states),
        "outlines": [np.round(o, 4).tolist() for o in sample.outlines or []],
        "spots": [] if sample.spots is None else np.round(sample.spots, 3).tolist(),
    }


def build_report(samples: Sequence[Sample], video: VideoInfo | None = None, model=None) -> dict:
    """The verdict on a recording, with everything needed to show why.

    A trained `model` (see `inference.classifier`) decides in place of the built-in rules.
    """
    pulses = read_pulses(samples)
    results = {m: measure(pulses, m) for m in METHODS} if pulses else {}
    measured = {m: r for m, r in results.items() if r is not None}
    readable = _readable_seconds(pulses) if pulses else 0.0
    limits = Quality(**model.info["limits"]) if model else LIMITS
    issues = find_issues(samples, pulses, readable, video, limits)
    # The method with the clearer pulse decides. The regions' agreement plays no part in the choice.
    method = max(measured, key=lambda m: measured[m].snr) if measured else None
    best = measured.get(method)
    learned = None
    if model and best and not any(issue.blocks == "all" for issue in issues):
        votes = model.predict(windows) if len(windows := Windows.of(pulses)) else [0.5]
        learned = float(np.mean(votes))
    verdict, score, summary = scoring.decide(best, issues, learned)
    lights = _lights(samples, pulses)
    around_mouth = [lights[i] for i in MOUTH_PATCHES] if lights else [True]
    if verdict == scoring.REAL and around_mouth.count(True) < len(around_mouth) / 2:
        summary += " No matching pulse was found around the mouth: the lips could still be fake."
    return {
        "verdict": verdict,
        # Rounded towards the middle, so it never shows a limit that was not reached.
        "score": None if score is None else 50 + int(score - 50),
        "summary": summary,
        "bpm": None if best is None else round(best.bpm),
        "method": method,
        "evidence": scoring.evidence(best) if best else [],
        "model": None if learned is None else model.info,  # None if it had no say
        "issues": [{"code": i.code, "message": i.message, "blocks": i.blocks} for i in issues],
        "regions": list(REGIONS),
        "map": lights,
        "seconds": round(samples[-1].t - samples[0].t, 2) if samples else 0.0,
        "readable_seconds": round(readable, 1),
        "needed_seconds": MIN_SECONDS,
        "signals": _signals(pulses, measured) if measured else None,
    }


def read_pulses(samples: Sequence[Sample]) -> Pulses | None:
    """Pulse waves of the regions, or None without at least two frames and a face."""
    if len(samples) < 2 or not any(s.states for s in samples):
        return None
    return extract_pulses(np.array([s.t for s in samples]), np.array([s.colour for s in samples]))


def _lights(samples: Sequence[Sample], pulses: Pulses | None) -> list[bool | None] | None:
    """Which lights of the pulse map are on, with None for patches that could not be read."""
    if pulses is None or all(s.patches is None for s in samples):
        return None
    unread = np.full((len(PATCH_ZONES), 3), np.nan)
    colour = np.array([unread if s.patches is None else s.patches for s in samples])
    match = pulse_map(np.array([s.t for s in samples]), colour, PATCH_ZONES, pulses)
    if not np.isfinite(match).any():
        return None
    return [None if math.isnan(m) else m >= MATCH for m in match.tolist()]


def _readable_seconds(pulses: Pulses) -> float:
    """Time during which at least two regions could be compared."""
    regions = np.isfinite(pulses.waves["pos"]).sum(axis=0)
    return float((regions >= 2).sum() / pulses.fs)


def quality(samples: Sequence[Sample], pulses: Pulses, video: VideoInfo | None) -> Quality:
    bits = video.bits_per_pixel if video else None  # unknown means live, frame by frame
    moves = np.linalg.norm(np.diff([s.centre for s in samples], axis=0), axis=1)
    return Quality(
        noise=_median(pulses.noise),
        speed=_median(moves / np.maximum(np.diff([s.t for s in samples]), 1e-3)),
        bits_per_pixel=math.inf if bits is None else bits,
        still=_median([s.still for s in samples]),
        light=_median(pulses.light),
    )


def find_issues(
    samples: Sequence[Sample],
    pulses: Pulses | None,
    readable: float,
    video: VideoInfo | None,
    limits: Quality = LIMITS,
) -> list[Issue]:
    """Everything about the recording that limits the verdict, most serious first."""
    faces = [s for s in samples if s.states]
    if not faces:
        return [
            Issue("no_face", "No face was found. Use a video that shows one face clearly.", "all")
        ]
    # All limits apply to the rounded numbers, so that no message contradicts itself.
    length, rate = round(samples[-1].t - samples[0].t, 1), round(pulses.fs) if pulses else 0
    slow = f"The video has only {rate} frames a second."
    if pulses and rate < MIN_FPS:
        return [Issue("low_frame_rate", f"{slow} At least {MIN_FPS:.0f} are needed.", "all")]
    if length < MIN_SECONDS:
        text = f"The clip is {length:.1f} seconds long. At least {MIN_SECONDS:.0f} are needed."
        return [Issue("short", text, "all")]
    if round(readable) < MIN_SECONDS:
        return [_why_unreadable(samples, faces)]

    issues, found = [], quality(samples, pulses, video)
    if found.light > limits.light:
        text = "The light on the face changes at heart-rate speed, which can imitate a pulse."
        issues.append(Issue("light", text, "real"))
    if found.bits_per_pixel < limits.bits_per_pixel or found.still > limits.still:
        text = "The picture is compressed or smoothed, which can erase a real pulse."
        issues.append(Issue("compressed", text, "deepfake"))
    if rate < GOOD_FPS:
        text = f"{slow} {GOOD_FPS:.0f} or more are better."
        issues.append(Issue("low_frame_rate", text, "deepfake"))
    if found.noise > limits.noise:
        text = "The picture is too noisy to show a pulse reliably. More light on the face helps."
        issues.append(Issue("noisy", text, "deepfake"))
    if found.speed > limits.speed:
        issues.append(Issue("moving", "The head moves too much for a steady reading.", "deepfake"))
    issues += _partly_hidden(faces)
    if round(readable) < GOOD_SECONDS:
        text = f"Only {readable:.0f} seconds could be read. {GOOD_SECONDS:.0f} or more are better."
        issues.append(Issue("brief", text))
    if video and video.cut:
        text = f"Only the first {samples[-1].t:.0f} seconds were examined."
        issues.append(Issue("long", text))
    return issues


UNREADABLE = {
    TURNED: ("turned", "The head is turned away. Two of the three regions must face the camera."),
    COVERED: ("covered", "Something covers most of the face, such as a hand, hair or a mask."),
    SMALL: ("small_face", "The face is too small. Move closer or use a higher resolution."),
    "absent": ("face_lost", "The face is out of view for too much of the video."),
    "frozen": ("frozen", "No region stays readable for long. The picture may be frozen or cut."),
}


def _why_unreadable(samples: Sequence[Sample], faces: Sequence[Sample]) -> Issue:
    causes = Counter(state for s in faces for state in s.states if state != OK)
    causes["absent"] = len(REGIONS) * (len(samples) - len(faces))
    cause, count = causes.most_common(1)[0]
    rare = count < 0.1 * len(REGIONS) * len(samples)
    code, text = UNREADABLE["frozen" if rare else cause]
    return Issue(code, text, "all")


def _partly_hidden(faces: Sequence[Sample]) -> list[Issue]:
    issues = []
    wording = {TURNED: "turned away", COVERED: "covered", SMALL: "too small to read"}
    for i, region in enumerate(REGIONS):
        hidden = Counter(s.states[i] for s in faces if s.states[i] != OK)
        share = hidden.total() / len(faces)
        if share > 0.1:
            how, name = wording[hidden.most_common(1)[0][0]], region.replace("_", " ")
            text = f"The {name} was {how} {100 * share:.0f}% of the time."
            issues.append(Issue(f"{region}_hidden", text))
    return issues


def _median(values) -> float:
    values = np.asarray(values)[np.isfinite(values)]
    return float(np.median(values)) if len(values) else 0.0


def _signals(pulses: Pulses, measured: dict[str, Measurement]) -> dict:
    """Waves, spectra and region comparisons for drawing, for each extraction method."""
    start, result = float(pulses.t[0]), {}
    for method, m in measured.items():
        waves = pulses.waves[method]
        beats = [
            beat_times(wave, pulses.fs, bpm) if math.isfinite(bpm) else np.empty(0)
            for wave, bpm in zip(waves, m.region_bpm, strict=True)
        ]
        pairs = combinations(np.flatnonzero(m.readable).tolist(), 2)
        result[method] = {
            "bpm": round(m.bpm),
            "waves": _plain(waves, 2),
            "beats": [_plain(b + start, 3) for b in beats],
            "region_bpm": _plain(m.region_bpm, 0),
            "region_snr": _plain(m.region_snr, 1),
            "spectrum": _plain(m.spectrum, 5),
            "correlation": _plain(m.correlation, 2),
            "lag_ms": _plain(m.lag_ms, 0),
            # Where each beat of one region falls in the other's cycle.
            "offsets": {f"{a}-{b}": _plain(beat_offsets(beats[a], beats[b]), 3) for a, b in pairs},
        }
    return {
        "start": round(start, 4),
        "fs": round(pulses.fs, 4),
        "bpm_grid": _plain(bpm_grid(), 0),
        **result,
    }


def _plain(values, digits: int) -> list:
    """Nested lists that JSON accepts, with None for missing numbers."""
    array = np.round(np.asarray(values, float), digits) + 0.0
    return np.where(np.isfinite(array), array, None).tolist()
