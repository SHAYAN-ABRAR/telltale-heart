"""Models that learn from labelled videos, to decide in place of the fixed rules.

A model judges one window of about ten seconds at a time, and a video's windows vote. Every
kind of model has the same four methods and its own file `suffix`, so another can be added to
`kinds` and nothing else:

    fit(windows, real)     learn from windows and whether each shows a real face
    predict(windows)       probability that each window shows a real face
    save(path), load(path)
"""

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ..signals.extraction import METHODS, Pulses
from ..signals.features import FEATURES, WINDOWS, measure_window, windows

RATE = 30  # samples a second that every recording is brought to
LENGTH = round(WINDOWS[0] * RATE)
FEATURE_NAMES = [f"{method} {name}" for method in METHODS for name in FEATURES]


class ModelError(ValueError):
    """A trained model, or the list of videos to train one on, can't be used."""


@dataclass
class Windows:
    """Stretches of recordings, in the two forms the models learn from."""

    features: np.ndarray  # (windows, len(FEATURE_NAMES)): the measurements the rules use
    waves: np.ndarray  # (windows, methods x regions, LENGTH): the pulse waves themselves

    def __len__(self):
        return len(self.features)

    def __getitem__(self, chosen) -> "Windows":
        return Windows(self.features[chosen], self.waves[chosen])

    @classmethod
    def of(cls, pulses: Pulses) -> "Windows":
        """Every window of one recording. There are none if too little of it was readable."""
        found = list(zip(*(windows(pulses, method) for method in METHODS), strict=False))
        if not found:
            return cls(np.empty((0, len(FEATURE_NAMES))), np.empty((0, 0, LENGTH), np.float32))
        measured = [[measure_window(w, pulses.fs).vector() for w in both] for both in found]
        waves = np.zeros((len(found), sum(len(w) for w in found[0]), LENGTH), np.float32)
        for i, both in enumerate(found):
            wave = np.nan_to_num(np.concatenate(both))  # a hidden region is silent
            at = np.arange(min(LENGTH, int(wave.shape[1] * RATE / pulses.fs))) / RATE * pulses.fs
            for row, channel in zip(waves[i], wave, strict=True):
                row[: len(at)] = np.interp(at, np.arange(len(channel)), channel)
        return cls(np.array(measured).reshape(len(found), -1), waves)

    @classmethod
    def join(cls, parts: list["Windows"]) -> "Windows":
        return cls(
            np.concatenate([p.features for p in parts]), np.concatenate([p.waves for p in parts])
        )


class LogisticModel:
    """Logistic regression on the measurements. The choice for up to a few hundred videos.

    Using a trained model needs only NumPy. The file is plain JSON, safe to open from anyone.
    """

    suffix = ".json"

    def __init__(self):
        self.info: dict = {}  # how it did on people it had not seen, written by training

    def fit(self, data: Windows, real: np.ndarray) -> None:
        from sklearn.linear_model import LogisticRegression
        from sklearn.preprocessing import StandardScaler

        scaler = StandardScaler().fit(data.features)
        # Balanced, because most datasets hold several fakes for every real video.
        found = LogisticRegression(class_weight="balanced", alpha=10, max_iter=1000)
        found.fit(scaler.transform(data.features), real)
        self.mean, self.scale = scaler.mean_, scaler.scale_
        self.weights, self.bias = found.coef_[0], float(found.intercept_[0])

    def predict(self, data: Windows) -> np.ndarray:
        z = (data.features - self.mean) / self.scale @ self.weights + self.bias
        return 1 / (1 + np.exp(-np.clip(z, -50, 50)))

    def save(self, path: Path) -> None:
        numbers = {k: getattr(self, k).tolist() for k in ("mean", "scale", "weights")}
        text = json.dumps(
            {"features": FEATURE_NAMES, **numbers, "bias": self.bias, "info": self.info}, indent=1
        )
        path.write_text(text, encoding="utf-8")

    @classmethod
    def load(cls, path: Path) -> "LogisticModel":
        stored, model = json.loads(path.read_text(encoding="utf-8")), cls()
        if stored["features"] != FEATURE_NAMES:
            raise ValueError("it was trained on other measurements; train it again")
        model.mean, model.scale, model.weights = (
            np.array(stored[k], float).reshape(len(FEATURE_NAMES))
            for k in ("mean", "scale", "weights")
        )
        model.bias, model.info = float(stored["bias"]), dict(stored["info"])
        return model


def kinds() -> dict[str, type]:
    """The models that can be trained, by name."""
    from .network import NetworkModel

    return {"logistic": LogisticModel, "cnn": NetworkModel}


def beats_guessing(info: dict) -> bool:
    """Whether a model was clearly better than a coin toss on people it had not seen."""
    return info.get("range", [0])[0] > 0.5


def load(path: str | Path):
    """Opens a trained model of either kind."""
    path = Path(path)
    try:
        if path.suffix == LogisticModel.suffix:  # does not need PyTorch
            return LogisticModel.load(path)
        return {kind.suffix: kind for kind in kinds().values()}[path.suffix].load(path)
    except ImportError as error:
        raise ModelError("This model needs PyTorch: uv sync --extra train") from error
    except Exception as error:  # whatever is wrong with the file, it is not a usable model
        raise ModelError(f"{path} can't be used as a trained model ({error}).") from error
