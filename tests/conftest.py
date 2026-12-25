import functools
from pathlib import Path

import pytest
from synthetic_face import Scene, write_video


@pytest.fixture(scope="session")
def clip(tmp_path_factory):
    """Renders a scene to a video file once per test session: clip("real.mp4", kind="real")."""
    folder = tmp_path_factory.mktemp("clips")

    @functools.cache
    def make(name: str, crf: int = 0, live: bool = False, **scene) -> Path:
        return write_video(folder / name, Scene(**{"seconds": 10, **scene}), crf, live)

    return make
