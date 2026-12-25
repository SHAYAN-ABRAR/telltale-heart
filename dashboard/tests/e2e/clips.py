"""Makes the videos for the browser tests: python clips.py <folder>

Every frame carries its own number as a row of black and white squares, so that a test can read
from the screen which frame it really shows. The number is in Gray code: exactly one square
changes from one frame to the next, which keeps the squares from looking like a jump themselves.
"""

import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import av
import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).parents[3] / "tests"))
from synthetic_face import Scene, write_video

BITS, SQUARE = 10, 24
RATE = 30


def scene(count: int, width: int = 640, height: int = 360, seed: int = 1) -> list[np.ndarray]:
    """A camera that pans over a landscape with large and small shapes, with grain."""
    rng = np.random.default_rng(seed)
    speed = 3
    land = np.zeros((height, width + speed * count))
    for size, strength in ((60, 40), (20, 12), (6, 5)):
        shapes = cv2.GaussianBlur(rng.normal(size=land.shape), (0, 0), size)
        land += strength * shapes / shapes.std()
    land += 128
    grain = rng.normal(0, 2, (8, height, width))
    frames = []
    for i in range(count):
        picture = land[:, speed * i : speed * i + width] + np.roll(grain[i % 8], 7 * i, axis=1)
        frame = np.clip(picture, 0, 255).astype(np.uint8)
        code = i ^ (i >> 1)
        for bit in range(BITS):
            frame[:SQUARE, bit * SQUARE : (bit + 1) * SQUARE] = 235 if code >> bit & 1 else 20
        frames.append(frame)
    return frames


def write(
    path: Path,
    frames: list,
    codec: str,
    sound: str | None = None,
    pixels: str = "yuv420p",
    **options: str,
) -> None:
    with av.open(str(path), "w") as file:
        video = file.add_stream(codec, rate=RATE, options=options)
        context = video.codec_context
        context.height, context.width = frames[0].shape
        context.pix_fmt = pixels
        context.gop_size = 30
        audio = file.add_stream(sound, rate=48000) if sound else None
        for i, frame in enumerate(frames):
            picture = av.VideoFrame.from_ndarray(frame, format="gray")
            picture = picture.reformat(format=pixels)
            picture.pts = i
            file.mux(video.encode(picture))
        file.mux(video.encode(None))
        if audio:
            time = np.arange(48000 * len(frames) // RATE) / 48000
            wave = (0.1 * np.sin(2 * np.pi * 440 * time)).astype(np.float32)[None]
            tone = av.AudioFrame.from_ndarray(wave, format="fltp", layout="mono")
            tone.sample_rate = 48000
            coder = audio.codec_context
            resampler = av.AudioResampler(coder.format, coder.layout, 48000, frame_size=960)
            for part in resampler.resample(tone):
                file.mux(audio.encode(part))
            file.mux(audio.encode(None))


def trim(source: Path, target: Path, first: int, shown: int) -> None:
    """Cuts off the start without encoding again. Playback has to begin at key frame `first`, so
    the file keeps the frames between it and `shown`, and hides them."""
    with av.open(str(source)) as old, av.open(str(target), "w") as new:
        stream = old.streams.video[0]
        copy = new.add_stream_from_template(stream)
        unit = round(1 / RATE / stream.time_base)
        for packet in old.demux(stream):
            if packet.pts is not None and packet.pts >= first * unit:
                packet.stream = copy
                packet.pts -= shown * unit
                packet.dts -= shown * unit
                new.mux(packet)


def alter(source: Path, target: Path, hidden: set[int], damaged: set[int]) -> None:
    """Changes single frames without encoding again. Hidden ones are still decoded, but no picture
    comes out: only VP8 has the bit `show_frame` in the first byte. Damaged ones are overwritten."""
    with av.open(str(source)) as old, av.open(str(target), "w") as new:
        stream = old.streams.video[0]
        copy = new.add_stream_from_template(stream)
        for packet in old.demux(stream):
            if packet.pts is None:
                continue
            frame = round(packet.pts * packet.time_base * RATE)
            data = bytes(packet)
            if frame in hidden:
                data = bytes([data[0] & ~0x10]) + data[1:]
            if frame in damaged:
                data = b"\xff" * len(data)
            changed = av.Packet(data)
            changed.stream, changed.time_base = copy, packet.time_base
            changed.pts, changed.dts = packet.pts, packet.dts
            changed.is_keyframe = packet.is_keyframe
            new.mux(changed)


def main(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    film = scene(120)
    fast = {"preset": "veryfast", "crf": "18", "sc_threshold": "0"}
    vpx = {"crf": "24", "deadline": "realtime", "cpu-used": "8"}
    x265 = {"preset": "ultrafast", "crf": "20", "x265-params": "log-level=none"}
    deep = "yuv420p10le"
    with ThreadPoolExecutor() as pool:
        jobs = [
            pool.submit(write, folder / "clean.mp4", film, "libx264", "aac", **fast),
            pool.submit(write, folder / "clean.mov", film, "libx264", **fast),
            pool.submit(write, folder / "clean.mkv", film, "libx264", **fast),
            pool.submit(write, folder / "clean.webm", film, "libvpx-vp9", "libopus", **vpx),
            pool.submit(write, folder / "vp8.webm", film[:60], "libvpx", b="3M", **vpx),
            pool.submit(write, folder / "cut.mp4", film[:50] + film[62:], "libx264", **fast),
            pool.submit(write, folder / "prores.mov", film[:30], "prores_ks", pixels="yuv422p10le"),
            pool.submit(
                write, folder / "av1-10bit.mkv", film, "libsvtav1", pixels=deep, preset="10"
            ),
            pool.submit(write, folder / "hevc-10bit.mov", film, "libx265", pixels=deep, **x265),
            pool.submit(write, folder / "large.mp4", scene(600, 1280, 720), "libx264", **fast),
            pool.submit(write, folder / "wide.mp4", scene(120, 1920, 1080), "libx264", **fast),
            pool.submit(write_video, folder / "face.mp4", Scene(kind="real", seconds=8)),
        ]
        for job in jobs:
            job.result()

    trim(folder / "clean.mov", folder / "trimmed.mp4", first=30, shown=40)
    vp8 = folder / "vp8.webm"
    alter(vp8, folder / "invisible.webm", hidden={20, 21, 22, *range(55, 60)}, damaged=set())
    alter(vp8, folder / "damaged.webm", hidden={39}, damaged={40})
    alter(folder / "wide.mp4", folder / "damaged.mp4", hidden=set(), damaged={70})
    whole = (folder / "clean.mp4").read_bytes()
    # The list of frames is at the end, so half a file has none.
    (folder / "broken.mp4").write_bytes(whole[: len(whole) // 2])
    (folder / "picture.mp4").write_bytes(b"\x89PNG\r\n\x1a\n" + bytes(1000))
    (folder / "empty.mp4").write_bytes(b"")
    (folder / "webm.mp4").write_bytes((folder / "clean.webm").read_bytes())
    with av.open(str(folder / "sound.mp4"), "w") as file:
        audio = file.add_stream("aac", rate=48000)
        nothing = np.zeros((1, 1024), np.float32)
        silence = av.AudioFrame.from_ndarray(nothing, format="fltp", layout="mono")
        silence.sample_rate = 48000
        for i in range(48):
            silence.pts = 1024 * i
            file.mux(audio.encode(silence))
        file.mux(audio.encode(None))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
