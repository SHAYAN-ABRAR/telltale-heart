"""The vision layer, checked on a rendered head whose geometry is known."""

import cv2
import numpy as np
import pytest
from synthetic_face import LEFT_EYE, LIPS, NOSE_BASE, RIGHT_EYE, ZONES, Head, Scene, frames

from deepfake_detector.vision.face import MOUTH_PATCHES, PATCH_ZONES, REGIONS, FaceReader


def read(scene, frame=None):
    with FaceReader() as reader:
        return reader.read(0.0, next(frames(scene))[1] if frame is None else frame)


def test_each_region_covers_much_of_its_own_part_of_the_face_and_no_other():
    scene = Scene(sway=0)
    zones = Head(scene).draw(0)[1]
    sample = read(scene)
    for i, name in enumerate(REGIONS):
        mask = np.zeros(zones.shape[:2], np.uint8)
        cv2.fillPoly(mask, [np.int32(sample.outlines[i] * scene.size)], 1)
        own = zones[..., ZONES.index(name)]
        assert zones[mask > 0].mean(axis=0)[ZONES.index(name)] > 0.85, name
        # A real pulse is weaker than a webcam's noise, so every bit of skin helps. The cheek
        # zones also hold the nose, jaw and chin, which move or grow beards and are left out.
        assert own[mask > 0].sum() > 0.3 * own.sum(), name


@pytest.mark.parametrize("skin", ["light", "medium", "dark"])
def test_every_skin_tone_is_readable(skin):
    sample = read(Scene(skin=skin))
    assert sample.states == ("ok", "ok", "ok")
    red, green, blue = sample.colour.T
    assert (red > green).all() and (green > blue).all()


def test_beard_and_eyebrows_do_not_leak_into_the_skin_colour():
    clean = read(Scene())
    bearded = read(Scene(beard=True))
    assert bearded.states == ("ok", "ok", "ok")
    # Hair is about five times darker than skin, so even a tenth of it would show up here.
    assert (bearded.colour > 0.97 * clean.colour).all()


@pytest.mark.parametrize(("yaw", "hidden"), [(40, "left_cheek"), (-40, "right_cheek")])
def test_turning_the_head_hides_only_the_far_cheek(yaw, hidden):
    states = dict(zip(REGIONS, read(Scene(yaw=lambda t: yaw)).states, strict=True))
    assert states.pop(hidden) == "turned"
    assert set(states.values()) == {"ok"}


@pytest.mark.parametrize("zone", ZONES)
def test_an_object_in_front_of_a_region_is_noticed(zone):
    sample = read(Scene(occluded=lambda t: zone))
    states = dict(zip(REGIONS, sample.states, strict=True))
    assert states[zone] != "ok"
    assert np.isnan(sample.colour[list(REGIONS).index(zone)]).all()


def test_a_standing_picture_is_told_from_camera_grain():
    first, second = (frame for _, frame in frames(Scene(sway=0, seconds=2, fps=1)))
    with FaceReader() as reader:
        still = [reader.read(t, f).still for t, f in enumerate((first, second, second, first[99:]))]
    assert still[1:3] == [pytest.approx(0.3, abs=0.1), 1]
    assert np.isnan(still[::3]).all(), "nothing to compare with"


def test_a_frame_without_a_face_gives_an_empty_sample():
    sample = read(Scene(present=lambda t: False))
    assert sample.states == ()
    assert sample.outlines is None
    assert np.isnan(sample.colour).all()


def test_a_distant_face_is_reported_as_too_small():
    small = cv2.resize(next(frames(Scene()))[1], (160, 120), interpolation=cv2.INTER_AREA)
    canvas = np.full((480, 640, 3), 90, np.uint8)
    canvas[180:300, 240:400] = small
    sample = read(None, canvas)
    assert sample.states == () or set(sample.states) <= {"small", "turned"}


def test_patches_are_spread_evenly_over_all_bare_skin():
    scene = Scene(sway=0)
    zones = Head(scene).draw(0)[1]
    spots = read(scene).spots * scene.size
    x, y = np.round(spots).astype(int).T
    assert (zones[y, x].sum(axis=1) > 0.6).all(), "every patch must lie on skin"
    gaps = np.linalg.norm(spots[:, None] - spots[None], axis=2)
    np.fill_diagonal(gaps, np.inf)
    face = np.ptp(np.nonzero(zones.sum(axis=2) > 0.5)[1])
    assert gaps.min() > 0.05 * face and gaps.min(axis=1).max() < 0.12 * face


@pytest.mark.parametrize("zone", range(3))
def test_a_patch_sees_only_the_skin_around_it(zone):
    base, zones = Head(Scene(sway=0)).draw(0)
    dimmed = base * (1 - 0.1 * zones[..., [zone]])
    before, after = (read(None, image.astype(np.uint8)) for image in (base, dimmed))
    x, y = np.round(before.spots * (640, 480)).astype(int).T
    share = cv2.blur(zones[..., zone], (25, 25))[y, x]
    change = 1 - (after.patches / before.patches).mean(axis=1)
    assert change[share > 0.99] == pytest.approx(0.1, abs=0.02)
    assert abs(change[share < 0.01]).max() < 0.03, "the mesh itself moves a little"
    assert (share[zone == PATCH_ZONES] > 0.5).mean() > 0.7, "zones match the anatomy"


def test_the_mouth_patches_are_the_ones_beside_and_below_the_lips():
    spots = read(Scene(sway=0)).spots * (640, 480)
    face = np.float32(Head(Scene(sway=0)).project(0)[1])
    lips, reach = cv2.convexHull(face[LIPS]), 0.135 * np.ptp(face[:, 0])
    near = [cv2.pointPolygonTest(lips, spot, True) > -reach for spot in spots.tolist()]
    under_the_nose = spots[:, 1] > face[NOSE_BASE, 1]
    assert set(np.flatnonzero(near & under_the_nose)) == set(MOUTH_PATCHES)


def test_a_blink_does_not_reach_the_patches():
    frame = next(frames(Scene(sway=0)))[1]
    pixels = Head(Scene()).project(0)[1]
    closed = frame.copy()
    for eye in (LEFT_EYE, RIGHT_EYE):
        cv2.fillPoly(closed, [np.int32(pixels[eye])], (90, 120, 170))
    change = read(None, closed).patches / read(None, frame).patches - 1
    assert abs(change).max() < 0.06, "the mesh itself moves a little"


def test_patches_turned_away_or_out_of_the_picture_are_not_read():
    turned = read(Scene(yaw=lambda t: 40))
    seen = np.isfinite(turned.patches).all(axis=1)
    assert not seen[PATCH_ZONES == 1].any()
    assert seen[PATCH_ZONES == 2].mean() > 0.8
    cut = next(frames(Scene(sway=0)))[1][:330]  # the picture ends between the nose and the mouth
    low = read(None, cut)
    below = low.spots[:, 1] > 1.05
    assert below.any() and np.isnan(low.patches[below]).all()
