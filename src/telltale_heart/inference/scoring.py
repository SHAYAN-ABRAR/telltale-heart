"""Explainable verdict from a measurement, with no training data.

Each rule places one measured value between what a face without a shared pulse gives and what a
real face gives, and votes from -1 (deepfake) to +1 (real). The score is the weighted sum.
The README says which recordings the reference values come from and how the rules did on others.

A poor recording can hide a pulse, and flickering light can imitate one. Such problems turn the
verdict they cast doubt on into "inconclusive".
"""

from dataclasses import dataclass

import numpy as np

from ..signals.features import Measurement

REAL, DEEPFAKE, INCONCLUSIVE = "real", "deepfake", "inconclusive"
REAL_FROM, DEEPFAKE_TO = 65, 35  # score limits, out of 100
SHARED_PULSE = 0.3  # correlation without which nothing is called real, however strong the rhythm


@dataclass(frozen=True)
class Rule:
    feature: str
    weight: float
    fake: float  # typical of regions that share nothing
    real: float  # typical of regions that share a pulse
    title: str
    unit: str
    meaning: str


RULES = (
    Rule("coherence", 0.45, 0.10, 0.50, "Regions pulse in step", "",
         "Correlation between the regions' pulse waves. 1 is identical, 0 is unrelated."),
    Rule("rate_spread", 0.15, 30, 5, "Same heart rate everywhere", "BPM apart",
         "Gap between the fastest and slowest region. One heart drives them all."),
    Rule("snr", 0.15, -1, 6, "Pulse stands out", "dB",
         "Strength of the pulse compared with everything else at heart-rate frequencies."),
    Rule("beat_mismatch", 0.10, 0.28, 0.15, "Beat spacing matches", "% apart",
         "How much the time between beats differs from region to region."),
    Rule("entropy", 0.10, 0.80, 0.55, "One clear rhythm", "% scattered",
         "How widely the energy is spread over different rates. A heartbeat is concentrated."),
    Rule("variability", 0.05, 200, 80, "Natural rhythm", "ms variation",
         "Variation between beats. Hearts vary a little; noise varies wildly."),
)  # fmt: skip


@dataclass(frozen=True)
class Issue:
    """Something about the recording that limits what can be concluded."""

    code: str
    message: str
    blocks: str = ""  # the verdict it casts doubt on: "real", "deepfake", "all" or none


def votes(m: Measurement) -> np.ndarray:
    """One vote per rule, about 0.9 at its reference values and never quite 1."""
    values = np.array([getattr(m, rule.feature) for rule in RULES])
    fake, real = (np.array([getattr(rule, side) for rule in RULES]) for side in ("fake", "real"))
    return np.tanh(1.5 * (2 * (values - fake) / (real - fake) - 1))


def score(m: Measurement) -> float:
    """0 leans fully to deepfake and 100 fully to real. This is not a probability."""
    return float(50 + 50 * votes(m) @ [rule.weight for rule in RULES])


def evidence(m: Measurement) -> list[dict]:
    """Every rule's measured value, what a real face gives, and which way it points."""
    rows = []
    for rule, vote in zip(RULES, votes(m), strict=True):
        percent = 100 if rule.unit.startswith("%") else 1
        digits = 2 if rule.feature == "coherence" else 0 if rule.unit != "dB" else 1
        rows.append(
            {
                "title": rule.title,
                "meaning": rule.meaning,
                "value": round(getattr(m, rule.feature) * percent, digits) + 0.0,
                "expected": round(rule.real * percent, digits),
                "digits": digits,
                "better": "higher" if rule.real > rule.fake else "lower",
                "unit": rule.unit,
                "vote": round(float(vote), 3),
                "weight": rule.weight,
            }
        )
    return rows


def decide(
    m: Measurement | None, issues: list[Issue], learned: float | None = None
) -> tuple[str, float | None, str]:
    """Returns the verdict, the score, and one or two sentences saying why.

    `learned` is a trained model's probability that the face is real. When it is given, it
    decides in place of the rules.
    """
    ruled = learned is None
    stops = [issue.message for issue in issues if issue.blocks == "all"]
    result = None if m is None else score(m) if ruled else 100 * learned
    if stops or m is None:
        reason = stops[0] if stops else "No pulse signal could be read from this face."
        return INCONCLUSIVE, result, reason

    found = result >= REAL_FROM and (not ruled or m.coherence >= SHARED_PULSE)
    doubts = [issue.message for issue in issues if issue.blocks == (REAL if found else DEEPFAKE)]
    if not found and result > DEEPFAKE_TO:
        reason = doubts[0] if doubts else "A longer clip of a still, evenly lit face would help."
        return INCONCLUSIVE, result, f"The evidence points both ways. {reason}"
    side = "real face" if found else "deepfake"
    if doubts:
        text = "The regions change together" if found else "No shared pulse was found"
        text = text if ruled else f"The trained model points to a {side}"
        return INCONCLUSIVE, result, f"{text}, but the recording could be the reason. {doubts[0]}"
    verdict = REAL if found else DEEPFAKE
    if not ruled:
        return verdict, result, f"The trained model finds the pulse pattern of a {side}."
    if found:
        text = f"The visible regions share one pulse at about {m.bpm:.0f} BPM."
        return verdict, result, f"{text} Their waves rise and fall together."
    text = "The recording is good enough to show a pulse, but the regions do not share one."
    if m.rate_spread >= 8:
        text += f" Their heart rates are {m.rate_spread:.0f} BPM apart."
    return verdict, result, text
