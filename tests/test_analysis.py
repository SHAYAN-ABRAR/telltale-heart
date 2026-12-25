"""Whole recordings, from encoded video file to verdict."""

import json
from contextlib import nullcontext
from types import SimpleNamespace

import numpy as np
import pytest
from synthetic_face import Scene, frames
from test_signals import T, beat, skin_trace

from deepfake_detector import analysis
from deepfake_detector.analysis import analyse_video, build_report, read_samples
from deepfake_detector.vision.face import MOUTH_PATCHES, PATCH_ZONES, FaceReader, Sample
from deepfake_detector.vision.video import VideoInfo


def report_on(path) -> dict:
    *_, report = analyse_video(path)
    json.dumps(report, allow_nan=False)  # must always be sendable
    return report


def real_face(t=T, strength=1.0, noise=0.02, seed=0) -> list[Sample]:
    """What the vision layer reports of a still person, without rendering any pictures."""
    traces = [skin_trace(beat(t=t, seed=seed), t, 0.008 * strength, noise, seed=s + 10 * seed)
              for s in range(3)]  # fmt: skip
    colour = np.stack(traces, axis=1)
    return [
        Sample(now, c, ("ok",) * 3, None, (1, 1), 0.3) for now, c in zip(t, colour, strict=True)
    ]


def codes(report) -> set[str]:
    return {issue["code"] for issue in report["issues"]}


@pytest.mark.parametrize(
    ("name", "scene"),
    [
        ("real.mp4", {"kind": "real"}),
        ("real.webm", {"kind": "real", "bpm": 95, "seed": 3}),
        ("real-light.mp4", {"kind": "real", "skin": "light", "bpm": 58, "seed": 4}),
        ("real-beard.mp4", {"kind": "real", "beard": True, "bpm": 84, "seed": 5}),
    ],
)
def test_a_shared_pulse_is_called_real_at_the_right_rate(clip, name, scene):
    report = report_on(clip(name, **scene))
    assert report["verdict"] == "real", report["summary"]
    assert report["bpm"] == pytest.approx(scene.get("bpm", 72), abs=4)


@pytest.mark.parametrize(
    ("name", "scene"),
    [
        ("incoherent.mp4", {"kind": "incoherent"}),
        ("incoherent.webm", {"kind": "incoherent", "seed": 3}),
        ("rhythms.mp4", {"kind": "rhythms", "seed": 4}),
        ("still.mp4", {"kind": "still", "seed": 5}),
    ],
)
def test_regions_without_a_shared_pulse_are_called_deepfake(clip, name, scene):
    report = report_on(clip(name, **scene))
    assert report["verdict"] == "deepfake", report["summary"]


def lit(report) -> np.ndarray:
    """Which lights of the pulse map are on."""
    return np.equal(report["map"], True)


def test_the_map_lights_up_a_real_face_and_leaves_a_fake_dark(clip):
    real, fake = report_on(clip("real.mp4")), report_on(clip("incoherent.mp4", kind="incoherent"))
    assert len(real["map"]) == len(fake["map"]) == len(real["track"][0]["spots"])
    assert lit(real).mean() > 0.95
    # Not zero: this head's nose is painted with the pulse of its cheeks, up to the forehead.
    assert lit(fake).mean() < 0.2
    assert "mouth" not in real["summary"] + fake["summary"]


def test_a_lip_sync_fake_passes_the_three_regions_but_not_the_map(clip):
    report = report_on(clip("lipsync.mp4", kind="lipsync"))
    assert report["verdict"] == "real", "the regions still hold much of the real face"
    assert lit(report)[PATCH_ZONES == 0].mean() > 0.95
    assert lit(report)[MOUTH_PATCHES].mean() < 0.15
    assert "around the mouth" in report["summary"]


def test_a_report_without_patches_has_no_map():
    """Training keeps only what it learns from."""
    report = build_report(real_face())
    assert (report["verdict"], report["map"]) == ("real", None)
    assert "mouth" not in report["summary"]


def test_flickering_light_is_not_mistaken_for_a_pulse(clip):
    report = report_on(clip("flicker.mp4", crf=8, kind="flicker"))
    assert report["verdict"] == "inconclusive"
    assert "light on the face changes" in report["summary"]


@pytest.mark.parametrize(
    ("name", "crf", "scene", "code"),
    [
        ("crushed.mp4", 32, {}, "compressed"),
        ("dark-room.mp4", 12, {"light": 0.25, "noise": 6.0}, "noisy"),
    ],
)
def test_a_recording_that_hides_the_pulse_is_never_called_deepfake(clip, name, crf, scene, code):
    report = report_on(clip(name, crf=crf, **scene))
    assert report["verdict"] == "inconclusive"
    assert code in codes(report)


def test_compression_is_noticed_even_when_the_bitrate_hides_it(clip):
    """As in a compressed clip that somebody saved again without loss."""
    report = build_report([sample for sample, _ in read_samples(clip("crushed.mp4", crf=32))])
    assert report["score"] <= 35, "nothing is left of the pulse"
    assert (report["verdict"], codes(report)) == ("inconclusive", {"compressed"})


def test_a_very_weak_pulse_is_not_called_a_missing_one():
    """This is a third of the weakest in clean recordings. A pulse is weaker on dark skin."""
    reports = [
        build_report(real_face(strength=0.2, noise=noise, seed=seed))
        for noise in (0.03, 0.05, 0.08)
        for seed in range(6)
    ]
    assert any(r["score"] <= 35 for r in reports), "too easy to prove anything"
    assert "deepfake" not in {r["verdict"] for r in reports}


def test_a_clip_under_five_seconds_shows_its_signal_but_gives_no_verdict(clip):
    report = report_on(clip("short.mp4", seconds=3.5))
    assert report["verdict"] == "inconclusive"
    assert "3.5 seconds long" in report["summary"]
    assert report["signals"]["pos"]["waves"]


def test_a_blink_of_a_clip_is_explained(clip):
    report = report_on(clip("blink.mp4", seconds=0.5))
    assert report["verdict"] == "inconclusive"
    assert (report["signals"], report["score"]) == (None, None)


def test_a_clip_without_a_face(clip):
    report = report_on(clip("empty.mp4", seconds=2, present=lambda t: False))
    assert codes(report) == {"no_face"}
    assert report["verdict"] == "inconclusive"


def test_too_few_frames_a_second(clip):
    report = report_on(clip("slideshow.mp4", fps=6, seconds=8))
    assert "low_frame_rate" in codes(report)
    assert report["verdict"] == "inconclusive"


@pytest.mark.parametrize("fps", [0.02, 1, 2])
def test_a_slideshow_is_refused_at_once(fps):
    assert codes(build_report(real_face(np.arange(30) / fps))) == {"low_frame_rate"}


def test_a_noisy_face_at_ten_frames_a_second_is_not_called_deepfake():
    """So few frames leave nothing to judge the noise by."""
    report = build_report(real_face(np.arange(0, 20, 0.1), noise=0.5))
    assert report["score"] <= 35
    assert (report["verdict"], codes(report)) == ("inconclusive", {"low_frame_rate"})


def test_limits_are_applied_to_the_numbers_that_messages_show():
    nearly_five_seconds = build_report(real_face(T[:150]))
    assert nearly_five_seconds["seconds"] == 4.97
    assert codes(nearly_five_seconds) == {"brief"}
    nearly_ten_frames = build_report(real_face(np.arange(0, 20, 1 / 9.6)))
    assert "At least 10" not in nearly_ten_frames["summary"]


def test_a_picture_that_freezes_is_judged_by_the_part_that_moved():
    samples = real_face()
    for sample in samples[360:]:
        sample.colour = samples[360].colour
    report = build_report(samples)
    assert report["verdict"] == "real", report["summary"]
    assert np.isnan(np.array(report["signals"]["pos"]["waves"], float)[:, -150:]).all()


def test_only_the_time_in_which_the_face_is_readable_counts_towards_the_limit(monkeypatch):
    class Film(list):
        info = VideoInfo(200.0)

    def read(t, frame):
        return Sample(t, np.ones((3, 3)), ("turned" if t < 100 else "ok",) * 3)

    film = Film((float(second), None) for second in range(200))
    monkeypatch.setattr(analysis, "Video", lambda path: nullcontext(film))
    monkeypatch.setattr(analysis, "FaceReader", lambda: nullcontext(SimpleNamespace(read=read)))
    *_, (last, video) = read_samples("film.mp4")
    assert last.t == 159, "a minute of readable face, after a hundred seconds of profile"
    assert video.cut


def test_a_long_video_says_how_much_of_it_was_examined():
    report = build_report(real_face(), VideoInfo(None, bits_per_pixel=9, cut=True))
    assert [i["message"] for i in report["issues"]] == ["Only the first 20 seconds were examined."]


def test_a_head_turned_far_is_judged_on_the_two_regions_still_in_view(clip):
    report = report_on(clip("turned.mp4", yaw=lambda t: 55.0))
    assert report["verdict"] == "real", report["summary"]
    assert "left_cheek_hidden" in codes(report)
    assert report["signals"]["pos"]["region_bpm"][1] is None


def test_a_full_profile_gives_no_verdict(clip):
    report = report_on(clip("profile.mp4", seconds=6, yaw=lambda t: 82.0))
    assert report["verdict"] == "inconclusive"
    assert codes(report) & {"turned", "no_face"}


def interrupted(**scene) -> dict:
    """A 14-second real face with something going wrong from second 5 to second 7."""
    with FaceReader() as reader:
        return build_report([reader.read(t, f) for t, f in frames(Scene(seconds=14, **scene))])


def during(value, otherwise):
    return lambda t: value if 5 <= t < 7 else otherwise


@pytest.mark.parametrize(
    ("scene", "note"),
    [
        ({"yaw": during(50.0, 0.0)}, "left_cheek_hidden"),
        ({"occluded": during("right_cheek", None)}, "right_cheek_hidden"),
        ({"present": during(False, True)}, None),
    ],
    ids=["head turn", "hand over cheek", "leaves the picture"],
)
def test_a_short_interruption_is_skipped_and_the_rest_still_counts(scene, note):
    report = interrupted(**scene)
    assert report["verdict"] == "real", report["summary"]
    assert note is None or note in codes(report)
    waves = np.array(report["signals"]["pos"]["waves"], float)
    if note:
        hidden = waves[["forehead_hidden", "left_cheek_hidden", "right_cheek_hidden"].index(note)]
        assert np.isnan(hidden[165:195]).all(), "a hidden region must leave a gap, not a guess"
    else:
        assert np.isnan(waves[:, 165:195]).all()
