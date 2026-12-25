"""Renders videos of a generic 3D head whose skin pulses in a way the tests control.

No real person is involved: the geometry is MediaPipe's canonical face model (Apache-2.0).
The pulse zones split the whole face by anatomy and know nothing about the detector's regions.

Make clips to try in the app:  uv run python tests/synthetic_face.py clips
"""

import sys
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from scipy.signal import butter, sosfiltfilt

ASSETS = Path(__file__).parent / "assets"
ZONES = ("forehead", "left_cheek", "right_cheek")

# Relative pulse strength in red, green and blue on skin (de Haan & van Leest 2014).
PULSE_RGB = np.array([0.33, 0.77, 0.53])
SKIN_RGB = {"light": (226, 178, 152), "medium": (186, 132, 102), "dark": (104, 70, 52)}

RIGHT_EYE = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7]
LEFT_EYE = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249]
RIGHT_BROW = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46]
LEFT_BROW = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]
LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
NOSE_BASE = 2
MOUTH = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
FACE_OVAL = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
    152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
]  # fmt: skip


@dataclass
class Scene:
    """One synthetic recording. `kind` decides how the three zones pulse."""

    kind: str = "real"  # real | lipsync | incoherent | rhythms | still | flicker
    seconds: float = 12.0
    fps: float = 30.0
    size: tuple[int, int] = (640, 480)
    bpm: float = 72.0
    # Peak-to-peak change relative to skin brightness. This gives waves of 0.10 % rms; in clean
    # recordings of real people (UBFC-rPPG) they measure 0.08 to 0.17 %.
    amplitude: float = 0.006
    skin: str = "medium"
    light: float = 1.0
    noise: float = 1.0  # sensor noise, in 8-bit levels
    sway: float = 2.0  # natural head movement, in pixels
    beard: bool = False
    yaw: Callable[[float], float] = lambda t: 0.0  # degrees, as a function of time
    present: Callable[[float], bool] = lambda t: True
    occluded: Callable[[float], str | None] = lambda t: None  # zone hidden behind a grey card
    seed: int = 0


def heartbeat(t: np.ndarray, bpm: float, rng: np.random.Generator, delay: float = 0.0):
    """A blood-volume wave with a dicrotic notch and natural beat-to-beat variation."""
    beats, now = [], t[0] - 3.0
    while now < t[-1] + 3.0:
        beats.append(now)
        now += 60 / bpm + 0.03 * np.sin(2 * np.pi * 0.25 * now) + rng.normal(0, 0.008)
    phase = np.interp(t - delay, beats, np.arange(len(beats))) % 1
    wave = np.exp(-(((phase - 0.3) / 0.13) ** 2)) + 0.35 * np.exp(-(((phase - 0.62) / 0.12) ** 2))
    return wave - wave.mean()


def zone_signals(scene: Scene, t: np.ndarray) -> np.ndarray:
    """Pulse of each zone over time, shape (len(t), 3)."""
    rng = np.random.default_rng(scene.seed)
    if scene.kind in ("real", "lipsync"):
        delays = (0.0, 0.012, 0.015)  # blood reaches the cheeks a few milliseconds apart
        return np.stack(
            [heartbeat(t, scene.bpm, np.random.default_rng(scene.seed), d) for d in delays], axis=1
        )
    if scene.kind == "incoherent":
        band = butter(3, (0.7, 4.0), "bandpass", fs=scene.fps, output="sos")
        noise = sosfiltfilt(band, rng.normal(size=(len(t) + 200, 3)), axis=0)[100:-100]
        return 0.35 * noise / noise.std(axis=0)
    if scene.kind == "rhythms":
        rates = scene.bpm * np.array([1.0, 1.35, 0.78])
        return np.stack(
            [heartbeat(t, b, np.random.default_rng(rng.integers(1e9))) for b in rates], 1
        )
    return np.zeros((len(t), 3))


class Head:
    """Draws the canonical face, and a soft map of which zone each pixel belongs to."""

    def __init__(self, scene: Scene):
        text = (ASSETS / "canonical_face_model.obj").read_text().splitlines()
        self.vertices = np.array(
            [line.split()[1:4] for line in text if line.startswith("v ")], float
        )
        self.triangles = np.array(
            [
                [int(c.split("/")[0]) - 1 for c in line.split()[1:4]]
                for line in text
                if line[:2] == "f "
            ]
        )
        self.scene = scene
        self.skin = np.array(SKIN_RGB[scene.skin], float)[::-1]  # BGR
        x, y = self.vertices[:, 0], self.vertices[:, 1]
        below_brows = self.vertices[[168, 223, 443], 1].max()
        self.zone_of_vertex = np.where(y > below_brows, 0, np.where(x > 0, 1, 2))

    def project(self, yaw: float) -> tuple[np.ndarray, np.ndarray]:
        a = np.radians(yaw)
        turn = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
        points = self.vertices @ turn.T
        width, height = self.scene.size
        scale = 1.25 * height / (45 - points[:, 2])
        pixels = np.stack(
            [width / 2 + points[:, 0] * scale, height * 0.52 - points[:, 1] * scale], 1
        )
        return points, pixels

    def draw(self, yaw: float) -> tuple[np.ndarray, np.ndarray]:
        """Returns the frame without pulse or noise (float BGR) and the zone map (h, w, 3)."""
        width, height = self.scene.size
        points, pixels = self.project(yaw)
        image = _backdrop(width, height)
        zones = np.zeros((height, width, 3), np.float32)

        centre, unit = pixels[[10, 152, 234, 454]].mean(axis=0), np.ptp(pixels[:, 1])
        hair = (32, 38, 48)
        neck = self.skin * 0.62
        cv2.ellipse(
            image,
            _pt(centre + (0, -0.12 * unit)),
            _pt((0.52 * unit, 0.62 * unit)),
            0,
            0,
            360,
            hair,
            -1,
            cv2.LINE_AA,
        )
        cv2.rectangle(
            image,
            _pt(centre + (-0.22 * unit, 0.3 * unit)),
            _pt(centre + (0.22 * unit, 0.8 * unit)),
            neck.tolist(),
            -1,
        )
        cv2.ellipse(
            image,
            _pt(centre + (0, 1.02 * unit)),
            _pt((0.85 * unit, 0.36 * unit)),
            0,
            0,
            360,
            (96, 78, 58),
            -1,
            cv2.LINE_AA,
        )

        corners = points[self.triangles]
        normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
        normals /= np.linalg.norm(normals, axis=1, keepdims=True)
        lamp = np.array([-0.25, 0.35, 0.9]) / np.linalg.norm([-0.25, 0.35, 0.9])
        shade = 0.55 + 0.45 * np.clip(normals @ lamp, 0, 1)
        for i in np.argsort(corners[:, :, 2].mean(axis=1)):
            if normals[i, 2] <= 0:
                continue
            polygon = np.round(pixels[self.triangles[i]] * 16).astype(np.int32)
            cv2.fillConvexPoly(image, polygon, (self.skin * shade[i]).tolist(), cv2.LINE_AA, 4)
            weights = np.bincount(self.zone_of_vertex[self.triangles[i]], minlength=3) / 3
            cv2.fillConvexPoly(zones, polygon, weights.tolist(), cv2.LINE_8, 4)
        image = cv2.GaussianBlur(image, (0, 0), 0.012 * unit)

        def fill(indices, colour):
            cv2.fillPoly(
                image, [np.round(pixels[indices] * 16).astype(np.int32)], colour, cv2.LINE_AA, 4
            )

        if self.scene.beard:
            jaw = [
                234,
                93,
                132,
                58,
                172,
                136,
                150,
                149,
                176,
                148,
                152,
                377,
                400,
                378,
                379,
                365,
                397,
                288,
                361,
                323,
                454,
                425,
                426,
                391,
                164,
                165,
                206,
                205,
            ]
            fill(jaw, (30, 34, 40))
            cv2.fillPoly(
                zones, [np.round(pixels[jaw] * 16).astype(np.int32)], (0, 0, 0), cv2.LINE_8, 4
            )
        if abs(yaw) < 70:
            lip = self.skin * (0.62, 0.6, 0.86)
            fill(LIPS, lip.tolist())
            fill(MOUTH, (self.skin * 0.35).tolist())
            for nostril, side in ((98, 1), (327, -1)):
                cv2.ellipse(
                    image,
                    _pt(pixels[nostril] + (0.018 * unit * side, 0)),
                    _pt((0.022 * unit, 0.012 * unit)),
                    0,
                    0,
                    360,
                    (self.skin * 0.4).tolist(),
                    -1,
                    cv2.LINE_AA,
                )
            for eye, brow in ((RIGHT_EYE, RIGHT_BROW), (LEFT_EYE, LEFT_BROW)):
                fill(eye, (225, 228, 230))
                iris = pixels[eye].mean(axis=0)
                cv2.circle(
                    image, _pt(iris), max(2, round(0.026 * unit)), (52, 74, 96), -1, cv2.LINE_AA
                )
                cv2.circle(
                    image, _pt(iris), max(1, round(0.012 * unit)), (12, 12, 12), -1, cv2.LINE_AA
                )
                fill(brow, (30, 36, 46))
        if self.scene.kind == "lipsync":  # such fakes repaint everything below the nose
            zones[round(pixels[NOSE_BASE, 1]) :] = 0
        features = np.zeros((height, width), np.uint8)
        for shape in (LIPS, RIGHT_EYE, LEFT_EYE, RIGHT_BROW, LEFT_BROW):
            cv2.fillPoly(features, [np.round(pixels[shape]).astype(np.int32)], 1)
        zones[features > 0] = 0
        return image, cv2.GaussianBlur(zones, (0, 0), 0.01 * unit)


def _backdrop(width: int, height: int) -> np.ndarray:
    column = np.linspace((112, 104, 96), (74, 68, 62), height, dtype=np.float32)
    return np.repeat(column[:, None], width, axis=1)


def _pt(xy) -> tuple[int, int]:
    return round(float(xy[0])), round(float(xy[1]))


def frames(scene: Scene) -> Iterator[tuple[float, np.ndarray]]:
    """Yields (seconds, BGR uint8 frame)."""
    head, rng = Head(scene), np.random.default_rng(scene.seed + 1)
    t = np.arange(round(scene.seconds * scene.fps)) / scene.fps
    pulse = zone_signals(scene, t) * scene.amplitude
    lamp = 1 + 0.01 * np.sin(2 * np.pi * 0.08 * t)  # slow daylight drift, same in every channel
    if scene.kind == "flicker":
        lamp = lamp + 0.01 * np.sin(2 * np.pi * 1.5 * t)
    width, height = scene.size
    # Windows into one large noise field are far cheaper than fresh noise for every frame.
    grain = rng.normal(0, scene.noise, (height + 97, width + 89, 3)).astype(np.float32)
    drawn_yaw = None
    for i, now in enumerate(t):
        yaw = float(scene.yaw(now))
        if drawn_yaw != yaw:
            base, zones = head.draw(yaw)
            # Light removed from the picture by one unit of blood in each zone.
            absorbed = [base * zones[..., [z]] * np.float32(PULSE_RGB[::-1]) for z in range(3)]
            drawn_yaw = yaw
        if scene.present(now):
            image = base
            for z in range(3):  # reflected colour falls as the pulse rises
                image = cv2.scaleAdd(absorbed[z], -pulse[i, z], image)
            sway = scene.sway * np.sin(2 * np.pi * np.array([0.23, 0.31]) * now)
            shift = np.array([[1, 0, sway[0]], [0, 1, 0.6 * sway[1]]])
            image = cv2.warpAffine(image, shift, (width, height), borderMode=cv2.BORDER_REPLICATE)
        else:
            image = _backdrop(width, height)
        zone = scene.occluded(now)
        if zone is not None:
            ys, xs = np.nonzero(zones[..., ZONES.index(zone)] > 0.5)
            image[ys.min() : ys.max(), xs.min() : xs.max()] = (150, 150, 150)
        y, x = rng.integers(0, (97, 89))
        noise = grain[y : y + height, x : x + width]
        yield now, cv2.addWeighted(image, scene.light * lamp[i], noise, 1, 0, dtype=cv2.CV_8U)


def write_video(path: Path, scene: Scene, crf: int = 0, live: bool = False) -> Path:
    """Encodes a scene as H.264 in .mp4, or VP9 in .webm. Higher `crf` compresses harder.

    The default loses nothing, because the app accuses nobody on the strength of a compressed video.
    `live` leaves the length out of a .webm, as browsers do when they record.
    """
    import av

    codec = "libx264" if path.suffix == ".mp4" else "libvpx-vp9"
    options = {"crf": str(crf)}
    if codec == "libx264":
        options["preset"] = "veryfast"
    else:
        options |= {"b": "0", "deadline": "realtime", "cpu-used": "8", "row-mt": "1"}
    with av.open(str(path), "w", options={"live": "1"} if live else {}) as container:
        stream = container.add_stream(codec, rate=round(scene.fps))
        stream.codec_context.width, stream.codec_context.height = scene.size
        stream.codec_context.pix_fmt = "yuv420p"
        stream.codec_context.options = options
        for _, image in frames(scene):
            container.mux(stream.encode(av.VideoFrame.from_ndarray(image, format="bgr24")))
        container.mux(stream.encode())
    return path


if __name__ == "__main__":
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "clips")
    folder.mkdir(parents=True, exist_ok=True)
    for kind in ("real", "incoherent", "lipsync"):
        print(write_video(folder / f"synthetic-{kind}.mp4", Scene(kind=kind, seconds=15)))
