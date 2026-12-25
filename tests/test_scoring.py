"""The verdict logic on its own."""

import numpy as np
import pytest

from deepfake_detector.inference.scoring import RULES, Issue, decide, evidence, score
from deepfake_detector.signals.features import Measurement


def measurement(**changes) -> Measurement:
    shared_pulse = {rule.feature: rule.real for rule in RULES}
    empty = np.full(3, np.nan)
    return Measurement(
        **{**shared_pulse, **changes}, bpm=70, region_bpm=empty, region_snr=empty,
        correlation=np.eye(3), phase=np.eye(3, dtype=complex), spectrum=np.ones((3, 199)),
    )  # fmt: skip


UNRELATED = {rule.feature: rule.fake for rule in RULES}


def test_weights_add_up_so_the_score_spans_0_to_100():
    assert sum(rule.weight for rule in RULES) == pytest.approx(1)
    assert 90 < score(measurement()) < 100
    assert 0 < score(measurement(**UNRELATED)) < 10


def test_poor_footage_can_excuse_a_missing_pulse_but_cannot_discredit_a_found_one():
    excuse = [Issue("noisy", "Too dark.", "deepfake")]
    assert decide(measurement(**UNRELATED), [])[0] == "deepfake"
    assert decide(measurement(**UNRELATED), excuse)[0] == "inconclusive"
    assert decide(measurement(), excuse)[0] == "real"


def test_light_that_can_imitate_a_pulse_casts_doubt_on_a_found_one_only():
    light = [Issue("light", "The light flickers.", "real")]
    verdict, _, reason = decide(measurement(), light)
    assert (verdict, "The light flickers." in reason) == ("inconclusive", True)
    assert decide(measurement(**UNRELATED), light)[0] == "deepfake"


def test_a_trained_model_replaces_the_score_but_not_the_doubts():
    excuse = [Issue("noisy", "Too dark.", "deepfake")]
    assert decide(measurement(), [], learned=0.1)[:2] == ("deepfake", 10)
    assert decide(measurement(**UNRELATED), [], learned=0.9)[:2] == ("real", 90)
    assert decide(measurement(), excuse, learned=0.1)[0] == "inconclusive"


def test_a_blocking_issue_stops_every_verdict():
    assert decide(measurement(), [Issue("short", "Too short.", "all")])[0] == "inconclusive"
    assert decide(None, [])[0] == "inconclusive"


def test_strong_rhythms_alone_never_count_as_real():
    """Each region beating clearly but separately is a fake, however clean each one looks."""
    assert decide(measurement(coherence=0.0), [])[0] != "real"


def test_evidence_explains_every_rule():
    rows = evidence(measurement(**UNRELATED))
    assert [r["title"] for r in rows] == [rule.title for rule in RULES]
    assert all(-1 < r["vote"] < -0.85 for r in rows)
    assert {r["better"] for r in rows} == {"higher", "lower"}
