"""Reading video files, including the awkward ones people really have."""

import struct
from fractions import Fraction

import av
import numpy as np
import pytest

from deepfake_detector.vision.video import Video, VideoError

TICK = Fraction(1, 1000)
# Dark at the top left and bright elsewhere, so that any turn or flip shows.
PICTURE = np.full((48, 64, 3), 200, np.uint8)
PICTURE[:24, :32] = 20
GRAIN = np.random.default_rng(0).integers(0, 255, (48, 64, 3), np.uint8)


def write(path, times, codec="libx264", pixels="yuv420p", picture=PICTURE, turn=0, **options):
    with av.open(str(path), "w", options=options) as file:
        stream = file.add_stream(codec, rate=30)
        context = stream.codec_context
        context.height, context.width = picture.shape[:2]
        context.pix_fmt, context.time_base = pixels, TICK
        if turn:
            stream.set_display_rotation(turn)
        for t in times:
            frame = av.VideoFrame.from_ndarray(picture, format="bgr24")
            frame.pts, frame.time_base = round(t / TICK), TICK
            file.mux(stream.encode(frame))
        file.mux(stream.encode())
    return path


def dark_corner(frame) -> str:
    h, w = frame.shape[0] // 2, frame.shape[1] // 2
    corners = {
        "top left": frame[:h, :w],
        "top right": frame[:h, w:],
        "bottom left": frame[h:, :w],
        "bottom right": frame[h:, w:],
    }
    return min(corners, key=lambda name: corners[name].mean())


def test_frames_carry_the_times_stored_in_the_file(tmp_path):
    times = [0, 0.04, 0.09, 0.12, 0.31, 0.35]  # phones and webcams do not keep a steady rate
    with Video(write(tmp_path / "uneven.mp4", times)) as video:
        assert [t for t, _ in video] == pytest.approx(times, abs=0.002)


def test_fast_video_is_thinned_to_about_thirty_frames_a_second(tmp_path):
    with Video(write(tmp_path / "fast.mp4", np.arange(120) / 120)) as video:
        assert 28 <= len(list(video)) <= 32


def test_twice_the_frames_do_not_pass_for_twice_the_detail(tmp_path):
    def bits(rate):
        times = np.arange(2 * rate) / rate
        path = write(tmp_path / f"{rate}.avi", times, "mjpeg", "yuvj420p", GRAIN)
        with Video(path) as video:
            list(video)
        return video.info.bits_per_pixel

    assert bits(60) == pytest.approx(bits(30), rel=0.05)


def test_an_uncompressed_windows_video_is_read_the_right_way_up(tmp_path):
    """UBFC-rPPG and many cameras store this format, with the rows from bottom to top."""
    path = write(tmp_path / "raw.avi", np.arange(5) / 30, "rawvideo", "bgr24", PICTURE[::-1])
    data = bytearray(path.read_bytes())
    height = data.index(b"strf") + 16
    struct.pack_into("<i", data, height, abs(struct.unpack_from("<i", data, height)[0]))
    path.write_bytes(data)
    with Video(path) as video:
        frames = [frame for _, frame in video]
    assert len(frames) == 5
    assert dark_corner(frames[0]) == "top left"


@pytest.mark.parametrize(
    ("turn", "corner"), [(90, "bottom left"), (180, "bottom right"), (-90, "top right")]
)
def test_a_phone_video_is_turned_upright(tmp_path, turn, corner):
    with Video(write(tmp_path / "phone.mp4", np.arange(5) / 30, turn=turn)) as video:
        _, frame = next(iter(video))
        assert frame.shape == ((64, 48, 3) if turn % 180 else (48, 64, 3))
    assert dark_corner(frame) == corner


def test_a_browser_recording_without_a_stored_length_is_measured_while_reading(tmp_path):
    path = write(tmp_path / "live.webm", np.arange(60) / 30, "libvpx", picture=GRAIN, live="1")
    with Video(path) as video:
        assert video.info.seconds is None
        list(video)
    size = path.stat().st_size
    assert video.info.bits_per_pixel == pytest.approx(size * 8 / (2 * 64 * 48 * 30), rel=0.2)


def test_an_incomplete_upload_is_used_as_far_as_it_goes(tmp_path):
    path = write(tmp_path / "cut.webm", np.arange(90) / 30, "libvpx", picture=GRAIN)
    path.write_bytes(path.read_bytes()[: int(0.8 * path.stat().st_size)])
    with Video(path) as video:
        assert 10 < len(list(video)) < 80


@pytest.mark.parametrize("damage", ["index missing", "not a video", "sound only", "missing file"])
def test_a_file_that_cannot_be_read_gives_a_clear_message(tmp_path, damage):
    path = tmp_path / "bad.mp4"
    if damage == "index missing":
        write(path, np.arange(60) / 30)
        path.write_bytes(path.read_bytes().split(b"moov")[0])
    elif damage == "not a video":
        path.write_bytes(b"\0\0\0\x20ftypisom" + bytes(range(256)) * 40)
    elif damage == "sound only":
        with av.open(str(path), "w") as file:
            stream = file.add_stream("aac", rate=44100)
            sound = av.AudioFrame.from_ndarray(np.zeros((1, 1024), np.float32), "fltp", "mono")
            sound.sample_rate = 44100
            file.mux(stream.encode(sound))
            file.mux(stream.encode())
    with pytest.raises(VideoError, match="can't be opened"), Video(path) as video:
        list(video)
