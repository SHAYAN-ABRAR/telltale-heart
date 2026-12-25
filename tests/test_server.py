"""The web interface: uploads, the live socket, and everything a client can get wrong."""

import asyncio
import json
import struct
import tempfile
from pathlib import Path

import cv2
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from synthetic_face import Scene, frames

from deepfake_detector.server import app as server


@pytest.fixture
def client():
    with TestClient(server.create_app()) as client:
        yield client


def upload(client, content: bytes) -> list[dict]:
    response = client.post("/api/analyse", content=content)
    assert response.status_code == 200, response.text
    return [json.loads(line) for line in response.text.splitlines()]


def temporary_files() -> set[Path]:
    return set(Path(tempfile.gettempdir()).glob("deepfake-detector-*"))


def test_upload_streams_progress_then_a_report_and_leaves_no_file(client, clip):
    before = temporary_files()
    events = upload(client, clip("real.mp4").read_bytes())
    assert [e["type"] for e in events[:2]] == ["progress", "progress"]
    report = events[-1]
    assert (report["type"], report["verdict"]) == ("report", "real")
    assert len(report["track"]) == 300
    assert temporary_files() == before


@pytest.mark.parametrize(
    "content", [b"", b"hello, not a video", b"#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n"]
)
def test_files_that_are_not_videos_are_refused_before_decoding(client, content):
    before = temporary_files()
    response = client.post("/api/analyse", content=content)
    assert response.status_code == 415
    assert "MP4" in response.json()["detail"]
    assert temporary_files() == before


def test_an_old_mov_file_without_its_type_at_the_start_is_accepted(client, clip):
    content = bytearray(clip("short.mp4", seconds=3.5).read_bytes())
    assert content[4:8] == b"ftyp"
    content[4:8] = b"skip"
    assert "3.5 seconds long" in upload(client, bytes(content))[-1]["summary"]


def test_a_cancelled_upload_raises_no_error_and_leaves_no_file():
    sent = [{"type": "http.request", "body": b"\x00\x00\x00\x20ftyp", "more_body": True}]
    scope = {"type": "http", "method": "POST", "path": "/api/analyse"}
    scope |= {"headers": [], "query_string": b""}
    before = temporary_files()

    async def receive():
        return sent.pop() if sent else {"type": "http.disconnect"}

    async def send(message):
        pass

    asyncio.run(server.create_app()(scope, receive, send))
    assert temporary_files() == before


def test_other_web_sites_can_not_send_anything(client):
    video = b"\x00\x00\x00\x20ftypisom" + bytes(4000)
    for origin in ("https://elsewhere.example", "null"):
        foreign = {"Origin": origin}
        assert client.post("/api/analyse", content=video, headers=foreign).status_code == 403
        socket = client.websocket_connect("/api/live", headers=foreign)
        with pytest.raises(WebSocketDisconnect) as closed, socket:
            pass
        assert closed.value.code == 1008
    own = {"Origin": "http://testserver"}
    assert client.post("/api/analyse", content=video, headers=own).status_code == 200


def test_a_damaged_video_is_explained(client):
    events = upload(client, b"\x00\x00\x00\x20ftypisom" + bytes(4000))
    assert events[-1]["type"] == "error"
    assert "can't be opened" in events[-1]["message"]


def test_an_oversized_upload_is_cut_off(client, monkeypatch):
    monkeypatch.setattr(server, "MAX_UPLOAD", 1024 * 1024)
    before = temporary_files()
    response = client.post("/api/analyse", content=b"\x00\x00\x00\x20ftyp" + bytes(2 * 1024 * 1024))
    assert response.status_code == 413
    assert temporary_files() == before


def packets(scene):
    for t, image in frames(scene):
        ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 100])
        assert ok
        yield struct.pack("<d", t) + jpeg.tobytes()


@pytest.mark.parametrize(("kind", "verdict"), [("real", "real"), ("incoherent", "deepfake")])
def test_live_session_reaches_the_right_verdict(client, kind, verdict):
    reports = []
    with client.websocket_connect("/api/live") as socket:
        for packet in packets(Scene(kind=kind, seconds=11)):
            socket.send_bytes(packet)
            reply = socket.receive_json()
            assert reply["type"] == "frame"
            assert reply["states"] == ["ok", "ok", "ok"]
            if round(reply["t"] * 30) % 15 == 0:
                reports.append(socket.receive_json())
    assert reports[2]["verdict"] == "inconclusive"  # one second in, nothing can be said yet
    assert reports[-1]["verdict"] == verdict


@pytest.mark.parametrize("packet", [b"", b"12345678", struct.pack("<d", 0) + b"nonsense",
                                    struct.pack("<d", float("nan")) + b"x"])  # fmt: skip
def test_live_session_closes_on_a_malformed_frame(client, packet):
    with client.websocket_connect("/api/live") as socket:
        socket.send_bytes(packet)
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
    assert closed.value.code == 1003


def test_live_session_survives_text_messages(client):
    with client.websocket_connect("/api/live") as socket:
        socket.send_text("hello")
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
    assert closed.value.code == 1003
    assert client.get("/api/health").json() == {"status": "ok"}
