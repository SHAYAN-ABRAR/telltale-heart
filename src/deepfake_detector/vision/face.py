"""Finds the face in each frame and reads the average colour of its skin.

Three large regions decide the verdict. Many small patches make up the pulse map.
"""

import math
from dataclasses import dataclass
from itertools import chain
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
# Small patches for the pulse map, evenly spread over the whole face and listed under the region
# nearest to them. Each is centred halfway between two Face Mesh points.
PATCHES = {
    "forehead": [(67, 69), (108, 109), (10, 151), (337, 338), (297, 299), (68, 104), (66, 108)]
    + [(296, 337), (298, 333), (69, 105), (107, 151), (151, 336), (299, 334), (8, 9), (47, 189)]
    + [(193, 193), (6, 197), (417, 417), (277, 413)],
    "left_cheek": [(264, 301), (259, 346), (345, 353), (281, 399), (371, 451), (330, 449)]
    + [(346, 346), (345, 447), (220, 440), (278, 360), (329, 425), (352, 352), (328, 328)]
    + [(294, 426), (266, 427), (280, 280), (322, 436), (411, 411), (433, 433), (432, 432)]
    + [(411, 432), (416, 434), (313, 335), (422, 424), (18, 428), (262, 418), (394, 431)]
    + [(394, 434), (175, 199), (396, 428)],
    "right_cheek": [(34, 71), (116, 124), (29, 117), (116, 227), (117, 117), (101, 229)]
    + [(142, 231), (51, 174), (123, 123), (100, 205), (48, 131), (50, 50), (36, 207), (64, 206)]
    + [(99, 99), (213, 213), (187, 187), (92, 216), (192, 214), (187, 212), (212, 212)]
    + [(202, 204), (83, 106), (169, 214), (169, 211), (32, 194), (18, 208), (171, 208)],
}
# Those beside and below the lips, which a lip-sync fake repaints.
_BY_THE_LIPS = {(92, 216), (212, 212), (202, 204), (83, 106), (18, 208)}
_BY_THE_LIPS |= {(322, 436), (432, 432), (422, 424), (313, 335), (18, 428)}
MOUTH_PATCHES = [i for i, pair in enumerate(chain(*PATCHES.values())) if pair in _BY_THE_LIPS]
_PATCH_POINTS = np.concatenate(list(PATCHES.values()))
PATCH_ZONES = np.repeat(range(len(PATCHES)), [len(pairs) for pairs in PATCHES.values()])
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

_OUTLINE = [link.start for link in _LINKS.FACE_LANDMARKS_FACE_OVAL]

MAX_SIDE = 1280  # larger frames are averaged down, which keeps mean colour intact
MIN_FACING = 0.45  # cosine of the angle to the camera beyond which skin is too foreshortened
MIN_PIXELS = 200  # skin pixels needed to average sensor noise away
MIN_SKIN = 0.3  # share of a region that must be bare skin; a full beard hides half a cheek
PATCH_SIDE = 0.14  # of a pulse-map patch, in face widths; neighbours overlap by about half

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
    patches: np.ndarray | None = None  # (patches, 3) mean RGB for the pulse map, NaN where unread
    spots: np.ndarray | None = None  # (patches, 2) centres in 0..1 picture coordinates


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
        start = np.clip(pixels.min(axis=0).astype(int), 0, (width - 1, height - 1))
        end = np.clip(pixels.max(axis=0).astype(int) + 1, start + 1, (width, height))
        face, places = frame[start[1] : end[1], start[0] : end[0]], pixels - start
        colour, states = _read_regions(face, places, visible)
        return Sample(
            t=t,
            colour=colour,
            states=states,
            outlines=[points[indices] for indices in REGIONS.values()],
            centre=tuple(pixels.mean(axis=0) / np.ptp(pixels[:, 0])),
            still=still,
            patches=_read_patches(face, places, visible),
            spots=points[_PATCH_POINTS].mean(axis=1),
        )

    def _unchanged(self, frame: np.ndarray) -> float:
        """Share of the picture, judged by every ninth pixel, that equals the frame before."""
        before, self._before = self._before, frame[::3, ::3, 1].copy()
        if before is None or before.shape != self._before.shape:
            return math.nan
        return float((before == self._before).mean())


def _read_regions(face, places, visible) -> tuple[np.ndarray, tuple[str, ...]]:
    """Mean RGB of the bare skin in each visible region.

    `face` is the part of the picture with the face, and `places` are the Face Mesh points in it.
    """
    colour = np.full((len(REGIONS), 3), np.nan)
    states = [OK if v else TURNED for v in visible]
    shapes = {i + 1: indices for i, indices in enumerate(REGIONS.values()) if visible[i]}
    label = _draw(face, places, shapes)
    inside = label > 0
    if not inside.any():
        return colour, tuple(SMALL if s == OK else s for s in states)
    label = label[inside]
    # Blurring first makes the choice of pixels follow the face, not the sensor noise.
    skin = _bare_skin(cv2.blur(face, (5, 5))[inside].astype(np.float32), label)
    values = face[inside]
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


def _read_patches(face, places, visible) -> np.ndarray:
    """Mean RGB of each patch of the pulse map, NaN where it is turned away or out of the picture.

    Hair and other covers stay in: they carry no pulse, so the map is dark there all the same.
    """
    mask = _draw(face, places, {1: _OUTLINE})
    side = max(1, round(PATCH_SIDE * np.ptp(places[:, 0])))
    kept = cv2.merge([cv2.bitwise_and(face, face, mask=mask), mask])
    sums = cv2.boxFilter(kept, cv2.CV_32F, (side, side), normalize=False, borderType=0)
    x, y = places[_PATCH_POINTS].mean(axis=1).astype(np.float32).T
    *bgr, count = cv2.remap(sums, x, y, cv2.INTER_LINEAR).reshape(-1, 4).T
    read = visible[PATCH_ZONES] & (count > 0.3 * side**2)
    return np.divide(bgr[::-1], count, out=np.full((3, len(x)), np.nan), where=read).T


def _draw(face, places, shapes: dict[int, list[int]]) -> np.ndarray:
    """Paints each shape with its number, and the eyes, eyebrows and lips with 0."""
    corners = np.round(places).astype(np.int32)
    label = np.zeros(face.shape[:2], np.uint8)
    for number, indices in shapes.items():
        cv2.fillPoly(label, [corners[indices]], number)
    margin = max(1, round(0.04 * np.ptp(places[:, 0])))
    for indices in _EXCLUDED:
        hull = cv2.convexHull(corners[indices])
        cv2.fillPoly(label, [hull], 0)
        cv2.polylines(label, [hull], True, 0, margin)
    return label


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
