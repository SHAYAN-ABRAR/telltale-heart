"""Finds the face in each frame and reads the average skin colour of three regions."""

import math
from dataclasses import dataclass
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

# Face Mesh points around each region. Left and right are the person's own. The regions are as
# large as bare skin allows: on real webcam footage the noise is stronger than the pulse, and
# averaging more skin is what brings the pulse out. Eyes, eyebrows, lips and hair are masked.
REGIONS = {
    "forehead": [10, 338, 297, 332, 284, 251, 301, 293, 334, 296, 336]
    + [9, 107, 66, 105, 63, 71, 21, 54, 103, 67, 109],
    "left_cheek": [346, 347, 348, 349, 277, 355, 358, 391, 322, 410, 287]
    + [273, 431, 395, 394, 364, 367, 433, 376, 352],
    "right_cheek": [117, 118, 119, 120, 47, 126, 129, 165, 92, 186, 57]
    + [43, 211, 170, 169, 135, 138, 213, 147, 123],
}
# The direction each region faces on MediaPipe's canonical face (x right, y up, z to the camera).
_NORMALS = np.array([[0.0, 0.2, 0.98], [0.55, 0.08, 0.83], [-0.55, 0.08, 0.83]])
_LINKS = vision.FaceLandmarksConnections
_EXCLUDED = [
    sorted({point for link in links for point in (link.start, link.end)})
    for links in (
        _LINKS.FACE_LANDMARKS_LEFT_EYE,
        _LINKS.FACE_LANDMARKS_RIGHT_EYE,
        _LINKS.FACE_LANDMARKS_LEFT_EYEBROW,
        _LINKS.FACE_LANDMARKS_RIGHT_EYEBROW,
        _LINKS.FACE_LANDMARKS_LIPS,
    )
]

MAX_SIDE = 1280  # larger frames are averaged down, which keeps mean colour intact
MIN_FACING = 0.45  # cosine of the angle to the camera beyond which skin is too foreshortened
MIN_PIXELS = 200  # skin pixels needed to average sensor noise away
MIN_SKIN = 0.3  # share of a region that must be bare skin; a full beard hides half a cheek

OK, TURNED, COVERED, SMALL = "ok", "turned", "covered", "small"


@dataclass(slots=True)
class Sample:
    """What one frame says about the face."""

    t: float  # seconds
    colour: np.ndarray  # (regions, 3) mean RGB, NaN where the region cannot be read
    states: tuple[str, ...] = ()  # why each region is or is not readable; empty without a face
    outlines: list[np.ndarray] | None = None  # region polygons in 0..1 picture coordinates
    centre: tuple[float, float] = (np.nan, np.nan)  # of the face, in face widths
    still: float = math.nan  # share of the picture that is exactly as it was one frame earlier


class FaceReader:
    """Follows one face through a recording. Frames must be given in time order."""

    def __init__(self):
        # Video mode also steadies the landmarks, so the regions do not shimmer.
        options = vision.FaceLandmarkerOptions(
            base_options=BaseOptions(
                model_asset_buffer=Path(__file__).with_name("face_landmarker.task").read_bytes()
            ),
            running_mode=vision.RunningMode.VIDEO,
            output_facial_transformation_matrixes=True,
        )
        self._landmarker = vision.FaceLandmarker.create_from_options(options)
        self._last_ms = -1
        self._before: np.ndarray | None = None

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        self._landmarker.close()

    def read(self, t: float, frame: np.ndarray) -> Sample:
        """Reads one BGR frame captured at `t` seconds."""
        still = self._unchanged(frame)
        scale = MAX_SIDE / max(frame.shape[:2])
        if scale < 1:
            frame = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        self._last_ms = max(self._last_ms + 1, round(t * 1000))  # MediaPipe needs rising times
        image = mp.Image(mp.ImageFormat.SRGB, cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        found = self._landmarker.detect_for_video(image, self._last_ms)
        if not found.face_landmarks:
            return Sample(t, np.full((len(REGIONS), 3), np.nan), still=still)

        height, width = frame.shape[:2]
        points = np.array([(p.x, p.y) for p in found.face_landmarks[0]])
        pixels = points * (width, height)
        facing = _NORMALS @ found.facial_transformation_matrixes[0][:3, :3].T
        visible = facing[:, 2] / np.linalg.norm(facing, axis=1) > MIN_FACING
        colour, states = _read_regions(frame, pixels, visible)
        return Sample(
            t=t,
            colour=colour,
            states=states,
            outlines=[points[indices] for indices in REGIONS.values()],
            centre=tuple(pixels.mean(axis=0) / np.ptp(pixels[:, 0])),
            still=still,
        )

    def _unchanged(self, frame: np.ndarray) -> float:
        """Share of the picture, judged by every ninth pixel, that equals the frame before."""
        before, self._before = self._before, frame[::3, ::3, 1].copy()
        if before is None or before.shape != self._before.shape:
            return math.nan
        return float((before == self._before).mean())


def _read_regions(frame, pixels, visible) -> tuple[np.ndarray, tuple[str, ...]]:
    """Mean RGB of the bare skin in each visible region."""
    colour = np.full((len(REGIONS), 3), np.nan)
    states = [OK if v else TURNED for v in visible]
    height, width = frame.shape[:2]
    left, top = np.clip(pixels.min(axis=0).astype(int), 0, (width - 1, height - 1))
    right, bottom = np.clip(
        pixels.max(axis=0).astype(int) + 1, (left + 1, top + 1), (width, height)
    )
    crop = frame[top:bottom, left:right]
    corners = np.round(pixels - (left, top)).astype(np.int32)

    label = np.zeros(crop.shape[:2], np.uint8)
    for i, indices in enumerate(REGIONS.values()):
        if visible[i]:
            cv2.fillPoly(label, [corners[indices]], i + 1)
    margin = max(1, round(0.04 * np.ptp(pixels[:, 0])))
    for indices in _EXCLUDED:
        hull = cv2.convexHull(corners[indices])
        cv2.fillPoly(label, [hull], 0)
        cv2.polylines(label, [hull], True, 0, margin)

    inside = label > 0
    if not inside.any():
        return colour, tuple(SMALL if s == OK else s for s in states)
    label = label[inside]
    # Blurring first makes the choice of pixels follow the face, not the sensor noise.
    skin = _bare_skin(cv2.blur(crop, (5, 5))[inside].astype(np.float32), label)
    values = crop[inside]
    for i in np.flatnonzero(visible):
        member = label == i + 1
        kept = member & skin
        if member.sum() < MIN_PIXELS:
            states[i] = SMALL
        elif kept.sum() < MIN_SKIN * member.sum():
            states[i] = COVERED
        else:
            colour[i] = values[kept].mean(axis=0)[::-1]
    return colour, tuple(states)


def _bare_skin(bgr: np.ndarray, label: np.ndarray) -> np.ndarray:
    """Marks pixels that match this face's own colour, leaving out hair, glare and objects.

    The reference comes from the face itself. Fixed skin-colour ranges misjudge dark skin.
    """
    luma = bgr.sum(axis=1) + 1e-6
    blue, green, red = (bgr / luma[:, None]).T
    skin = np.abs(red - np.median(red)) < 0.06
    skin &= np.abs(green - np.median(green)) < 0.04
    skin &= red - blue > 0.02  # true of every skin tone, and of no grey, white or blue cover
    skin &= bgr.max(axis=1) < 250
    skin &= luma > 0.4 * np.median(luma)
    for region in np.unique(label):
        member = (label == region) & skin
        if member.any():
            typical = np.median(luma[member])
            skin[member] = (luma[member] > 0.6 * typical) & (luma[member] < 1.5 * typical)
    return skin
