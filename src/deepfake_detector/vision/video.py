"""Reads video files as frames with their true capture times."""

import math
from collections.abc import Iterator
from contextlib import suppress
from dataclasses import dataclass
from itertools import chain
from pathlib import Path

import av
import numpy as np

_MIN_SPACING = 0.8 / 30  # seconds; faster video is thinned to about 30 frames a second


class VideoError(ValueError):
    """The file cannot be read as a video."""

    def __init__(self):
        super().__init__("This file can't be opened as a video. Try an MP4 or WebM file.")


@dataclass
class VideoInfo:
    seconds: float | None  # None when the file does not say, as with browser recordings
    # How much detail the encoder kept in the part read so far, at 30 frames a second or more.
    bits_per_pixel: float | None = None
    cut: bool = False  # whether the rest of the file was left unread


class Video:
    """An open video file. Iterating gives (seconds, BGR frame)."""

    def __init__(self, path: str | Path):
        # PyAV, because OpenCV 5.1 crashes the whole process on ordinary uncompressed AVI files.
        # It gets a Path, because FFmpeg would follow text that looks like a web address.
        try:
            self._file = av.open(Path(path))
        except av.FFmpegError as error:
            raise VideoError from error
        length = self._file.duration
        self.info = VideoInfo(length / av.time_base if length else None)
        frames = self._decode()
        first = next(frames, None)
        if first is None:
            self._file.close()
            raise VideoError
        self._frames = chain([first], frames)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self._file.close()

    def __iter__(self) -> Iterator[tuple[float, np.ndarray]]:
        return self._frames

    def _decode(self) -> Iterator[tuple[float, np.ndarray]]:
        if not self._file.streams.video:
            return
        stream = self._file.streams.video[0]
        start = (self._file.start_time or 0) / av.time_base
        bits, count, last = 0, 0, -math.inf
        with suppress(av.FFmpegError):  # a cut-off file is used as far as it goes
            for packet in self._file.demux(stream):
                bits += 8 * packet.size
                try:
                    frames = packet.decode()
                except av.FFmpegError:
                    continue  # one damaged stretch
                for frame in frames:
                    count += 1
                    # The frame's own time; the nominal frame rate is often wrong.
                    if frame.time is None or frame.time - start - last < _MIN_SPACING:
                        continue
                    last = frame.time - start
                    if last > 0:
                        pixels = frame.width * frame.height * max(30 * last, count)
                        self.info.bits_per_pixel = bits / pixels
                    image = frame.to_ndarray(format="bgr24")
                    turns = round(frame.rotation / 90)  # phones store how they were held
                    yield last, np.ascontiguousarray(np.rot90(image, turns)) if turns else image
