"""HTTP and WebSocket interface. Nothing is kept: an upload is deleted once it is analysed."""

import asyncio
import json
import logging
import os
import tempfile
from collections.abc import Generator
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import WebSocketException
from starlette.requests import ClientDisconnect, HTTPConnection

from ..analysis import analyse_video
from ..vision.video import VideoError
from .live import BadFrame, LiveSession

MAX_UPLOAD = 500 * 1024 * 1024
MAX_PARALLEL = max(1, (os.cpu_count() or 4) // 4)  # each analysis keeps a few cores busy
WEB = Path(__file__).parents[1] / "web"
# What bytes 4 to 8 of an MP4 or MOV can say. Old MOV files start without "ftyp".
MP4_STARTS = (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip")
WEBM_START = b"\x1aE\xdf\xa3"
log = logging.getLogger("deepfake_detector")


def create_app(model=None) -> FastAPI:
    """The whole application. A trained `model` decides in place of the built-in rules."""
    guard = [Depends(_own_page_only)]
    app = FastAPI(title="Deepfake detector", docs_url=None, redoc_url=None, dependencies=guard)
    uploads, cameras = asyncio.Semaphore(MAX_PARALLEL), asyncio.Semaphore(MAX_PARALLEL)

    @app.exception_handler(ClientDisconnect)
    def cancelled(request, error):
        """The browser stopped sending, so nobody is waiting for an answer."""
        return Response(status_code=400)

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    @app.post("/api/analyse")
    async def analyse(request: Request) -> StreamingResponse:
        """Takes a video as the raw request body and streams JSON lines: progress, then a report."""
        path = await _save(request)
        events = _events(analyse_video(path, model), path, uploads)
        return StreamingResponse(events, media_type="application/x-ndjson")

    @app.websocket("/api/live")
    async def live(socket: WebSocket):
        await socket.accept()
        if cameras.locked():
            await socket.close(1013, "Too many live sessions are open. Try again in a moment.")
            return
        async with cameras:
            session = await run_in_threadpool(LiveSession, model)
            try:
                while True:
                    packet = await socket.receive_bytes()
                    for message in await run_in_threadpool(session.push, packet):
                        await socket.send_json(message)
            except WebSocketDisconnect:
                pass
            except (BadFrame, KeyError) as error:  # KeyError: text arrived instead of bytes
                await socket.close(1003, str(error))
            finally:
                await run_in_threadpool(session.close)

    app.mount("/", StaticFiles(directory=WEB, html=True))
    return app


def _own_page_only(connection: HTTPConnection):
    """Keeps other web sites from making the browser feed their files to this server.

    shortcut: DNS rebinding gets past this. Check the Host header too if there is ever
    anything here worth reading.
    """
    origin = connection.headers.get("origin")
    if origin and urlsplit(origin).netloc != connection.headers.get("host"):
        if connection.scope["type"] == "websocket":
            raise WebSocketException(1008)
        raise HTTPException(403, "This request came from another web site.")


async def _save(request: Request) -> Path:
    """Writes the body to a temporary file, refusing anything too large or not a video."""
    handle, name = tempfile.mkstemp(prefix="deepfake-detector-")
    path, size, start = Path(name), 0, b""
    try:
        with os.fdopen(handle, "wb") as file:
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_UPLOAD:
                    limit = MAX_UPLOAD // 1024 // 1024
                    raise HTTPException(
                        413, f"This file is over the {limit} MB limit. Trim the clip."
                    )
                if len(start) < 12:
                    start += chunk[:12]
                await run_in_threadpool(file.write, chunk)
        # Checked before FFmpeg sees it: playlists can make it open other files or addresses.
        if start[4:8] not in MP4_STARTS and start[:4] != WEBM_START:
            raise HTTPException(415, "This isn't an MP4, MOV or WebM video.")
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path


async def _events(steps: Generator[dict], path: Path, slots: asyncio.Semaphore):
    """Runs the analysis off the event loop and cleans up even if the browser goes away."""
    try:
        if slots.locked():
            yield _line({"type": "queued"})
        async with slots:
            while event := await run_in_threadpool(next, steps, None):
                yield _line(event)
    except VideoError as error:
        yield _line({"type": "error", "message": str(error)})
    except Exception:
        log.exception("analysis failed")
        yield _line(
            {"type": "error", "message": "The analysis stopped unexpectedly. Try another clip."}
        )
    finally:
        steps.close()
        path.unlink(missing_ok=True)


def _line(event: dict) -> bytes:
    return json.dumps(event, separators=(",", ":"), allow_nan=False).encode() + b"\n"
