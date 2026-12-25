"""Every control of the interface, driven in a real browser.

Chrome or Edge is needed: Playwright's own Chromium cannot play H.264.
"""

import json
import re
import socket
import threading
import time
from contextlib import contextmanager
from itertools import pairwise

import cv2
import numpy as np
import pytest
import uvicorn
from playwright.sync_api import Error, expect, sync_playwright
from synthetic_face import Scene, frames
from test_training import Always, recording

from deepfake_detector import analysis
from deepfake_detector.server.app import create_app
from deepfake_detector.vision.face import Sample

ANALYSIS = 60_000  # ms allowed for an analysis on a busy machine


@contextmanager
def serving(model=None):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(create_app(model), port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.05)
    yield f"http://localhost:{port}"
    server.should_exit = True
    thread.join(timeout=10)


@pytest.fixture(scope="session")
def address():
    with serving() as address:
        yield address


@pytest.fixture(scope="session")
def launch():
    """Starts the installed Chrome or Edge with the given switches."""
    with sync_playwright() as playwright:

        def start(*switches):
            for channel in ("chrome", "msedge"):
                try:
                    return playwright.chromium.launch(channel=channel, args=switches)
                except Error:
                    continue
            pytest.skip("needs Google Chrome or Microsoft Edge")

        yield start


@pytest.fixture(scope="session")
def browser(launch):
    browser = launch()
    yield browser
    browser.close()


@pytest.fixture
def page(browser, address):
    yield from opened(browser, address)


def opened(browser, address, **options):
    """A fresh page that fails the test if anything is logged as an error."""
    context = browser.new_context(viewport={"width": 1440, "height": 900}, **options)
    page = context.new_page()
    problems = []
    page.on("pageerror", lambda error: problems.append(str(error)))
    page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
    page.problems = problems
    page.goto(address)
    yield page
    context.close()
    assert not problems


def ink(page, canvas: str) -> int:
    """How many pixels of a canvas have something drawn on them."""
    return page.evaluate(
        """id => { const c = document.getElementById(id);
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 0; return n; }""",
        canvas,
    )


def wait_until_playing(page, past: float):
    # Playwright's wait_for_function needs eval, which the page's security policy forbids.
    deadline = time.monotonic() + 15
    while page.evaluate("document.getElementById('video').currentTime") <= past:
        assert time.monotonic() < deadline, "the video never started"
        page.wait_for_timeout(50)


def drop(page, video, name: str):
    """Drops a file on the page, away from the box that invites it."""
    page.route(f"**/{name}", lambda route: route.fulfill(path=video))
    page.evaluate(
        """async (name) => {
          const blob = await (await fetch(name)).blob();
          const data = new DataTransfer();
          data.items.add(new File([blob], name, { type: 'video/webm' }));
          const options = { dataTransfer: data, bubbles: true, cancelable: true };
          for (const type of ['dragover', 'drop'])
            document.body.dispatchEvent(new DragEvent(type, options));
        }""",
        name,
    )


def pixels(page, canvas: str) -> str:
    return page.evaluate("id => document.getElementById(id).toDataURL()", canvas)


def test_uploading_a_real_face_and_using_every_playback_and_chart_control(page, clip):
    expect(page.get_by_text("Drop a video here")).to_be_visible()
    page.set_input_files("#file", clip("real.mp4"))
    expect(page.get_by_role("button", name="Cancel")).to_be_visible()
    expect(page.locator("#word")).to_have_text("Real", timeout=ANALYSIS)
    expect(page.get_by_role("button", name="Cancel")).to_be_hidden()
    expect(page.locator("#lanes")).to_contain_text("72 BPM")
    expect(page.locator("#decider")).to_be_hidden()
    expect(page.locator("#evidence tbody tr")).to_have_count(6)
    expect(page.locator("#matrix .value")).to_have_count(3)

    # It starts playing by itself, muted, with outlines and playhead following.
    wait_until_playing(page, 0.5)
    assert ink(page, "overlay") > 1000
    page.get_by_role("button", name="Pause").click()
    expect(page.get_by_role("button", name="Play")).to_be_visible()
    stopped = page.evaluate("document.getElementById('video').currentTime")
    page.wait_for_timeout(300)
    assert page.evaluate("document.getElementById('video').currentTime") == stopped

    # The slider, the keyboard and a click on the waves all move the video.
    slider = page.get_by_role("slider", name="Position in the video")
    slider.fill("6")
    expect(page.locator("#time")).to_have_text("0:06 / 0:10")
    before = pixels(page, "waves")
    slider.press("Home")
    expect(page.locator("#time")).to_have_text("0:00 / 0:10")
    slider.press("ArrowRight")
    assert page.evaluate("document.getElementById('video').currentTime") > 0.05
    assert pixels(page, "waves") != before, "the playhead must move"
    page.locator("#waves").scroll_into_view_if_needed()
    box = page.locator("#waves").bounding_box()
    page.mouse.click(box["x"] + box["width"] * 4.5 / 12, box["y"] + 40)
    expect(page.locator("#time")).to_have_text("0:04 / 0:10")

    # Hovering explains the charts.
    page.mouse.move(box["x"] + 300, box["y"] + 60)
    expect(page.get_by_role("tooltip")).to_contain_text("forehead beat")
    expect(page.get_by_role("tooltip")).to_contain_text("ms")
    chart = page.locator("#spectrum")
    chart.hover()
    expect(page.get_by_role("tooltip")).to_contain_text("BPM")
    page.mouse.move(5, 5)
    expect(page.get_by_role("tooltip")).to_be_hidden()

    # Switching the extraction method redraws all three panels.
    drawn = [pixels(page, "waves"), pixels(page, "spectrum"), page.inner_text("#matrix")]
    other = page.locator("#method-pos[aria-pressed=false], #method-chrom[aria-pressed=false]")
    other.click()
    after = [pixels(page, "waves"), pixels(page, "spectrum"), page.inner_text("#matrix")]
    assert all(a != b for a, b in zip(drawn, after, strict=True))

    page.get_by_label("Pulse map").uncheck()
    assert ink(page, "overlay") > 1000
    page.get_by_label("Outline regions").uncheck()
    assert ink(page, "overlay") == 0
    page.get_by_label("Outline regions").check()
    assert ink(page, "overlay") > 1000

    page.get_by_text("What the checks mean").click()
    expect(page.locator("#meanings dl")).to_be_visible()

    page.get_by_role("button", name="Open another video").click()
    expect(page.get_by_text("Drop a video here")).to_be_visible()
    expect(page.get_by_text("A real face has one pulse")).to_be_visible()
    expect(page.locator("#lanes")).to_contain_text("No signal")


def test_dropping_a_fake_webm_on_the_page(page, clip):
    drop(page, clip("incoherent.webm", kind="incoherent", seed=3), "dropped.webm")
    expect(page.locator("#word")).to_have_text("Deepfake", timeout=ANALYSIS)
    expect(page.locator("#summary")).to_contain_text("do not share one")
    expect(page.locator("#matrix")).to_contain_text("unrelated")
    expect(page.locator("#map-reading")).to_contain_text("no pulse that the whole face shares")
    wait_until_playing(page, 0.3)


def test_the_pulse_map_blinks_with_the_heart(browser, address, clip):
    *_, report = analysis.analyse_video(clip("real.mp4"))
    beats = report["signals"][report["method"]]["beats"][0]
    for page in opened(browser, address, reduced_motion="no-preference"):
        page.set_input_files("#file", clip("real.mp4"))
        reading = re.compile(r"7\d of 77 lights are on")
        expect(page.locator("#map-reading")).to_have_text(reading, timeout=ANALYSIS)
        page.get_by_role("button", name="Pause").click()
        page.get_by_label("Outline regions").uncheck()
        slider, sizes = page.get_by_role("slider", name="Position in the video"), []
        for beat, following in pairwise(beats[2:8]):
            for time_ in (beat, (beat + following) / 2):
                slider.fill(str(time_))
                sizes.append(ink(page, "overlay"))
        assert min(sizes[::2]) > 1.2 * max(sizes[1::2]), "larger on every beat than between beats"


def test_what_the_map_says_never_contradicts_the_verdict(page, clip):
    *_, report = analysis.analyse_video(clip("real.mp4"))
    cases = [  # verdict, the verdict that a problem casts doubt on, lights on, what to say
        ("real", "", 77, "77 lights are on. There the skin beats with the rest of the face."),
        ("real", "", 40, "Where a light is off, no matching pulse was found."),
        ("real", "deepfake", 40, "The others may be off only because of the recording."),
        ("real", "", 5, "5 of 77 lights are on. The recording is not good enough for the map."),
        ("inconclusive", "deepfake", 5, "The recording is not good enough for the map."),
        ("inconclusive", "all", 5, "The recording is not good enough for the map."),
        ("inconclusive", "real", 77, "There the skin changes with the rest of the face, but"),
        ("deepfake", "", 5, "There is no pulse that the whole face shares."),
    ]
    page.route("**/api/analyse", lambda route: route.fulfill(body=json.dumps(report) + "\n"))
    for verdict, blocks, on, says in cases:
        report |= {"verdict": verdict, "map": [True] * on + [False] * (77 - on)}
        report["issues"] = [{"code": "", "message": "", "blocks": blocks}]
        page.set_input_files("#file", clip("real.mp4"))
        expect(page.locator("#map-reading")).to_contain_text(says)
        page.get_by_role("button", name="Open another video").click()


def test_a_lip_sync_fake_is_dark_below_the_nose(page, clip):
    page.set_input_files("#file", clip("lipsync.mp4", kind="lipsync"))
    expect(page.locator("#word")).to_have_text("Real", timeout=ANALYSIS)
    expect(page.locator("#map-reading")).to_contain_text("no matching pulse was found")
    expect(page.locator("#summary")).to_contain_text("around the mouth")


def test_a_trained_model_decides_and_says_how_good_it_is(browser, clip):
    with serving(Always(0.1)) as address:
        for page in opened(browser, address):
            page.set_input_files("#file", clip("real.mp4"))
            expect(page.locator("#word")).to_have_text("Deepfake", timeout=ANALYSIS)
            expect(page.locator("#decider")).to_contain_text("right 80% of the time")
            expect(page.locator("#evidence tbody tr")).to_have_count(6)


def test_dropping_a_video_during_an_analysis_replaces_it(page, clip):
    page.set_input_files("#file", clip("real.mp4"))
    expect(page.locator("#status")).to_contain_text("Reading the face", timeout=ANALYSIS)
    drop(page, clip("incoherent.webm", kind="incoherent", seed=3), "second.webm")
    expect(page.locator("#status")).to_contain_text("Reading the face")
    expect(page.get_by_role("button", name="Cancel")).to_be_visible()
    expect(page.locator("#progress")).to_be_visible()
    expect(page.locator("#word")).to_have_text("Deepfake", timeout=ANALYSIS)
    expect(page.locator("#status")).to_have_text("second.webm")
    wait_until_playing(page, 0.3)


def test_a_browser_recording_without_a_stored_length_can_be_searched(page, clip):
    page.set_input_files("#file", clip("recorded.webm", live=True, kind="incoherent", seed=3))
    expect(page.locator("#word")).to_have_text("Deepfake", timeout=ANALYSIS)
    page.get_by_role("slider", name="Position in the video").fill("6")
    expect(page.locator("#time")).to_contain_text("0:06 / 0:09")


def test_cancelling_an_analysis_and_starting_another(page, clip):
    page.set_input_files("#file", clip("real.mp4"))
    expect(page.locator("#status")).to_contain_text("Reading the face", timeout=ANALYSIS)
    page.get_by_role("button", name="Cancel").click()
    expect(page.get_by_text("Drop a video here")).to_be_visible()
    expect(page.locator("#progress")).to_be_hidden()
    page.set_input_files("#file", clip("short.mp4", seconds=3.5))
    expect(page.locator("#word")).to_have_text("Inconclusive", timeout=ANALYSIS)
    expect(page.locator("#summary")).to_contain_text("3.5 seconds long")
    expect(page.locator("#lanes")).to_contain_text("BPM")


def test_a_file_that_is_not_a_video_is_explained_and_can_be_replaced(page, tmp_path):
    notes = tmp_path / "notes.mp4"
    notes.write_text("not a video at all")
    page.set_input_files("#file", notes)
    expect(page.locator("#status")).to_contain_text("isn't an MP4, MOV or WebM")
    expect(page.get_by_text("Drop a video here")).to_be_visible()
    page.problems.clear()  # the browser logs the refused request itself


def test_losing_the_server_is_explained(page, clip):
    page.route("**/api/analyse", lambda route: route.abort())
    page.set_input_files("#file", clip("short.mp4", seconds=3.5))
    expect(page.locator("#status")).to_contain_text("isn't responding")
    page.problems.clear()


def test_losing_the_server_halfway_is_explained(page, clip):
    page.evaluate(
        """() => { window.fetch = async () => new Response(new ReadableStream({ start(body) {
          body.enqueue(new TextEncoder().encode('{"type":"progress","seconds":1,"total":9}\\n'));
          setTimeout(() => body.error(new TypeError('network error')), 300);
        } })); }"""
    )
    page.set_input_files("#file", clip("short.mp4", seconds=3.5))
    expect(page.locator("#status")).to_contain_text("Reading the face: 1 of 9")
    expect(page.locator("#status")).to_contain_text("isn't responding")


def test_a_video_that_is_longer_than_what_was_read(page, clip, monkeypatch):
    monkeypatch.setattr(analysis, "MAX_FACE_SECONDS", 6.0)
    page.set_input_files("#file", clip("real.mp4"))
    expect(page.locator("#word")).to_have_text("Real", timeout=ANALYSIS)
    expect(page.locator("#notes")).to_contain_text("Only the first 6 seconds")
    page.get_by_role("button", name="Pause").click()
    slider = page.get_by_role("slider", name="Position in the video")
    slider.fill("5")
    assert ink(page, "overlay") > 1000
    drawn = ink(page, "waves")
    slider.fill("9")
    assert ink(page, "overlay") == 0, "no outline where no face was looked for"
    assert ink(page, "waves") > 0.8 * drawn, "the waves stay"


def test_the_play_button_after_opening_another_video(browser, address, clip):
    short = clip("short.mp4", seconds=3.5)
    for page in opened(browser, address, reduced_motion="reduce"):  # nothing plays by itself
        for _ in range(2):
            page.set_input_files("#file", short)
            expect(page.locator("#status")).to_have_text("short.mp4", timeout=ANALYSIS)
            page.get_by_role("button", name="Play").click()
            expect(page.get_by_role("button", name="Pause")).to_be_visible()


def test_the_layout_fits_a_phone(browser, address, clip):
    for page in opened(browser, address):
        page.set_viewport_size({"width": 390, "height": 844})
        page.set_input_files("#file", clip("short.mp4", seconds=3.5))
        expect(page.locator("#word")).to_have_text("Inconclusive", timeout=ANALYSIS)
        assert page.evaluate("document.documentElement.scrollWidth") <= 390
        spilling = page.evaluate(
            """() => [...document.querySelectorAll('.lane, .lane *, #matrix *, #evidence *')]
            .filter((e) => e.scrollWidth > e.clientWidth && e.clientWidth)
            .map((e) => e.textContent)"""
        )
        assert spilling == []


def with_webcam(launch, folder, pictures):
    """A browser whose webcam shows these pictures in a loop."""
    recording = folder / "camera.mjpeg"
    with recording.open("wb") as file:
        for picture in pictures:
            file.write(cv2.imencode(".jpg", picture, [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes())
    return launch(
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        f"--use-file-for-fake-video-capture={recording}",
    )


@pytest.mark.parametrize(("kind", "word"), [("real", "Real"), ("incoherent", "Deepfake")])
def test_the_webcam_reaches_a_verdict_and_stops(launch, address, tmp_path, kind, word):
    face = (image for _, image in frames(Scene(kind=kind, seconds=24, seed=6)))
    camera = with_webcam(launch, tmp_path, face)
    for page in opened(camera, address):
        page.get_by_role("button", name="Webcam").click()
        page.get_by_role("button", name="Start webcam").click()
        expect(page.locator("#status")).to_contain_text("Hold still", timeout=20_000)
        assert ink(page, "overlay") > 1000
        expect(page.locator("#word")).to_have_text(word, timeout=30_000)
        expect(page.locator("#status")).to_contain_text("Verdict covers the last")
        page.get_by_label("Outline regions").uncheck()
        expect(page.locator("#map-reading")).to_contain_text("of 77 lights are on")
        assert ink(page, "overlay") > 1000, "the lights alone"
        page.locator("#method-chrom").click()
        expect(page.locator("#method-chrom")).to_have_attribute("aria-pressed", "true")
        page.get_by_role("button", name="Stop webcam").click()
        expect(page.get_by_role("button", name="Start webcam")).to_be_visible()
        expect(page.locator("#map-reading")).to_be_hidden()
        expect(page.locator("#word")).to_be_visible()  # the last verdict stays on screen
        page.get_by_role("button", name="Video file").click()
        expect(page.get_by_text("Drop a video here")).to_be_visible()
    camera.close()


def test_webcam_pictures_arrive_in_order_whichever_is_encoded_first(launch, address, tmp_path):
    camera = with_webcam(launch, tmp_path, (np.full((240, 320, 3), i, np.uint8) for i in range(60)))
    for page in opened(camera, address):
        page.evaluate(
            """() => {
              const encode = HTMLCanvasElement.prototype.toBlob;
              let count = 0;
              HTMLCanvasElement.prototype.toBlob = function (done, ...how) {
                const wait = count++ % 2 ? 0 : 100;
                encode.call(this, (jpeg) => setTimeout(done, wait, jpeg), ...how);
              };
            }"""
        )
        page.get_by_role("button", name="Webcam").click()
        page.get_by_role("button", name="Start webcam").click()
        expect(page.locator("#status")).to_contain_text("No face in view", timeout=20_000)
        page.wait_for_timeout(1000)
        expect(page.locator("#status")).to_contain_text("No face in view")
    camera.close()


def test_live_charts_follow_the_verdict_until_the_reader_chooses(launch, address, tmp_path):
    def report(seconds, method=None, hidden=False):
        colour = recording(True, seed=1)
        colour[:, 0] = np.nan if hidden else colour[:, 0]
        states = ("covered" if hidden else "ok", "ok", "ok")
        rows = enumerate(colour[: round(30 * seconds) + 1])
        made = analysis.build_report([Sample(i / 30, c, states, None, (1, 1)) for i, c in rows])
        return json.dumps({"type": "report", **made, "method": method or made["method"]})

    shape = [[0.4, 0.2], [0.6, 0.2], [0.5, 0.3]]
    face = {"type": "frame", "t": 0, "states": ["ok"] * 3, "outlines": [shape] * 3}
    sockets = []
    camera = with_webcam(launch, tmp_path, (np.full((240, 320, 3), i, np.uint8) for i in range(60)))
    for page in opened(camera, address):
        page.route_web_socket("**/api/live", lambda socket: sockets.append(socket))
        page.get_by_role("button", name="Webcam").click()
        page.get_by_role("button", name="Start webcam").click()
        expect(page.locator("#status")).to_have_text("Looking for a face")
        pos, chrom = page.locator("#method-pos"), page.locator("#method-chrom")
        page.evaluate(
            """() => { window.said = []; const line = document.getElementById('said-verdict');
            new MutationObserver(() => window.said.push(line.textContent))
              .observe(line, { childList: true }); }"""
        )
        sockets[0].send(json.dumps(face))
        sockets[0].send(report(0.1))  # too early for any method
        sockets[0].send(report(17, "chrom"))
        expect(chrom).to_have_attribute("aria-pressed", "true")
        sockets[0].send(report(18, "pos"))
        expect(pos).to_have_attribute("aria-pressed", "true")
        chrom.click()
        sockets[0].send(report(19, "pos"))
        expect(page.locator("#status")).to_contain_text("last 19 seconds")
        expect(chrom).to_have_attribute("aria-pressed", "true")
        said = page.evaluate("window.said")
        assert [text.split(".")[0] for text in said] == ["Inconclusive", "Real"], "news only"

        # A stopped session keeps showing its last seconds, whichever method is chosen.
        drawn = pixels(page, "waves")
        page.get_by_role("button", name="Stop webcam").click()
        pos.click()
        assert pixels(page, "waves") != drawn
        chrom.click()
        assert pixels(page, "waves") == drawn

        page.get_by_role("button", name="Start webcam").click()
        expect(page.locator("#status")).to_have_text("Looking for a face")
        sockets[1].send(report(18, hidden=True))
        expect(page.locator("#waves-reading")).to_contain_text("a left cheek heartbeat")
        expect(page.locator("#lanes")).to_contain_text("No signal")
    camera.close()


def test_a_blocked_webcam_is_explained(browser, address):
    for page in opened(browser, address):
        page.evaluate(
            """() => { navigator.mediaDevices.getUserMedia =
            async () => { throw new DOMException('no', 'NotAllowedError'); }; }"""
        )
        page.get_by_role("button", name="Webcam").click()
        page.get_by_role("button", name="Start webcam").click()
        expect(page.locator("#status")).to_contain_text("blocked the webcam")
        expect(page.get_by_role("button", name="Start webcam")).to_be_enabled()


def test_webcam_permission_that_comes_too_late_starts_nothing(browser, address):
    for page in opened(browser, address):
        page.evaluate(
            """() => { navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => {
              window.allow = () => {
                const stream = document.createElement('canvas').captureStream();
                window.camera = stream.getTracks()[0];
                resolve(stream);
              }; }); }"""
        )
        page.get_by_role("button", name="Webcam").click()
        page.get_by_role("button", name="Start webcam").click()
        page.get_by_role("button", name="Video file").click()
        page.evaluate("() => window.allow()")
        page.wait_for_timeout(300)
        expect(page.get_by_text("Drop a video here")).to_be_visible()
        expect(page.get_by_role("button", name="Stop webcam")).to_be_hidden()
        assert page.evaluate("() => window.camera.readyState") == "ended"
