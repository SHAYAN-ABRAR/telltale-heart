"""One webcam session: frames in, overlay positions and a rolling report out."""

import math
import struct
from collections import deque

import cv2
import numpy as np

from ..analysis import build_report, track_point
from ..vision.face import FaceReader, Sample

MEMORY = 20.0  # seconds of signal the rolling verdict looks back on
REPORT_EVERY = 0.5  # seconds
_HEADER = struct.Struct("<d")  # capture time in seconds, then a JPEG


class BadFrame(ValueError):
    """The client sent something that is not a timed JPEG frame."""


class LiveSession:
    def __init__(self, model=None):
        self._model = model
        self._reader = FaceReader()
        self._samples: deque[Sample] = deque()
        self._reported = -math.inf

    def close(self):
        self._reader.close()

    def push(self, packet: bytes) -> list[dict]:
        """Reads one frame and returns the messages to send back."""
        if len(packet) <= _HEADER.size:
            raise BadFrame("empty frame")
        (t,) = _HEADER.unpack_from(packet)
        if not math.isfinite(t) or (self._samples and t <= self._samples[-1].t):
            raise BadFrame("frame times must increase")
        frame = cv2.imdecode(np.frombuffer(packet, np.uint8, offset=_HEADER.size), cv2.IMREAD_COLOR)
        if frame is None:
            raise BadFrame("not a JPEG")
        self._samples.append(self._reader.read(t, frame))
        while t - self._samples[0].t > MEMORY:
            self._samples.popleft()
        messages = [{"type": "frame", **track_point(self._samples[-1])}]
        if t - self._reported >= REPORT_EVERY:
            self._reported = t
            messages.append({"type": "report", **build_report(self._samples, model=self._model)})
        return messages
