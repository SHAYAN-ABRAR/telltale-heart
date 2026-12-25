"""Learning from labelled recordings, from single traces to the whole command line."""

import csv
import pickle
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pytest
import torch
from synthetic_face import heartbeat
from test_signals import FS, T, skin_trace

from deepfake_detector.analysis import LIMITS, build_report
from deepfake_detector.cli import main
from deepfake_detector.inference import network
from deepfake_detector.inference.classifier import ModelError, Windows, kinds, load
from deepfake_detector.signals.extraction import bandpass, extract_pulses
from deepfake_detector.training import Clip, _splits, read_list, train
from deepfake_detector.vision.face import Sample


@pytest.fixture(autouse=True)
def quick_training(monkeypatch):
    """Tests run side by side, and data this clear needs few rounds."""
    monkeypatch.setattr(network, "EPOCHS", 15)
    torch.set_num_threads(2)


def recording(real: bool, seed: int) -> np.ndarray:
    """Skin colour of three regions, (frames, 3, 3), with one shared pulse or only noise."""
    rng = np.random.default_rng(seed)
    if real:
        pulse = heartbeat(T, rng.uniform(55, 100), rng)
        waves = [pulse] * 3
    else:
        waves = [0.8 * bandpass(rng.normal(size=len(T)), FS) for _ in range(3)]
    strength, noise = rng.uniform(0.003, 0.008), rng.uniform(0.02, 0.1)
    traces = [skin_trace(w, amplitude=strength, noise=noise, seed=rng.integers(1e9)) for w in waves]
    return np.stack(traces, axis=1)


@pytest.fixture(scope="module")
def dataset():
    """40 people, each with one real recording and one fake: windows, labels and people."""
    parts = [
        Windows.of(extract_pulses(T, recording(real, 100 * person + real)))
        for person in range(40)
        for real in (True, False)
    ]
    count = [len(p) for p in parts]
    real = np.repeat([True, False] * 40, count)
    return Windows.join(parts), real, np.repeat(np.arange(80) // 2, count)


@pytest.mark.parametrize("kind", ["logistic", "cnn"])
def test_a_model_recognises_people_it_has_not_seen_and_survives_saving(dataset, kind, tmp_path):
    windows, real, person = dataset
    model, seen = kinds()[kind](), person < 28
    model.fit(windows[seen], real[seen])
    chance = model.predict(windows[~seen])
    assert ((chance >= 0.5) == real[~seen]).mean() > 0.85

    model.info = {"limits": {"noise": 0.001}}
    model.save(tmp_path / f"model{model.suffix}")
    again = load(tmp_path / f"model{model.suffix}")
    assert again.info == model.info
    np.testing.assert_allclose(again.predict(windows[~seen]), chance, rtol=1e-5)


def test_fine_tuning_adjusts_a_network_and_keeps_what_it_knows(dataset):
    windows, real, person = dataset
    model = kinds()["cnn"]()
    model.fit(windows[person < 28], real[person < 28])
    before = model.predict(windows[person >= 34])
    few = (person >= 28) & (person < 34)
    model.fit(windows[few], real[few])
    after = model.predict(windows[person >= 34])
    assert not np.allclose(before, after)
    assert ((after >= 0.5) == real[person >= 34]).mean() > 0.8


def test_nobody_is_on_both_sides_of_a_test():
    rng = np.random.default_rng(0)
    groups = np.repeat(np.arange(12), 5)
    clips = [Clip(Path(), rng.random() < 0.3, group) for group in groups]
    held_out = []
    for seen, unseen in _splits(clips):
        assert not set(groups[seen]) & set(groups[unseen])
        held_out += unseen.tolist()
    assert sorted(held_out) == list(range(60))


@pytest.mark.parametrize(
    "rows",
    [
        "",
        "a.mp4,real,ann\na.mp4,fake,ann\n",
        # Two groups each, but holding out two of the three people leaves only one kind of video.
        "a.mp4,real,ann\na.mp4,fake,ben\na.mp4,real,cat\na.mp4,fake,cat\n",
    ],
)
def test_too_few_people_are_noticed_before_any_video_is_read(tmp_path, rows):
    (tmp_path / "a.mp4").touch()
    (tmp_path / "list.csv").write_text(f"path,label,group\n{rows}")
    with pytest.raises(ModelError, match="too few groups"):
        train(tmp_path / "list.csv", tmp_path / "model", cache=tmp_path / "features")
    assert not (tmp_path / "features").exists()


class Always:
    """A stand-in for a trained model that gives every window the same probability."""

    def __init__(self, chance, **limits):
        self.chance = chance
        self.info = {"limits": asdict(LIMITS) | limits, "balanced_accuracy": 0.8}

    def predict(self, windows):
        return np.full(len(windows), self.chance)


@pytest.mark.parametrize(
    ("model", "verdict", "score"),
    [
        (Always(0.1), "deepfake", 10),
        (Always(0.9), "real", 90),
        (Always(0.646), "inconclusive", 64),  # not 65, where "real" begins
        (Always(0.354), "inconclusive", 36),
        (Always(0.1, noise=1e-5), "inconclusive", 10),  # far noisier than what it learned from
    ],
)
def test_a_model_decides_in_place_of_the_rules_within_the_quality_it_knows(model, verdict, score):
    colour = recording(True, seed=5)
    states = ("ok",) * 3
    samples = [Sample(t, c, states, None, (1, 1)) for t, c in zip(T, colour, strict=True)]
    assert build_report(samples)["verdict"] == "real"
    report = build_report(samples, model=model)
    assert report["verdict"] == verdict
    assert report["score"] == score
    assert report["model"]["balanced_accuracy"] == 0.8
    assert len(report["evidence"]) == 6, "the signals are still explained"


def test_a_model_is_not_named_where_it_had_no_say():
    colour = recording(True, seed=1)[:100]  # three seconds
    samples = [Sample(t, c, ("ok",) * 3, None, (1, 1)) for t, c in zip(T, colour, strict=False)]
    report = build_report(samples, model=Always(0.9))
    assert (report["verdict"], report["model"]) == ("inconclusive", None)


def test_files_that_are_no_model_are_refused_without_running_what_is_inside(tmp_path):
    class Trap:
        def __reduce__(self):
            return (tmp_path / "sprung").touch, ()

    (tmp_path / "trap.pt").write_bytes(pickle.dumps(Trap()))
    (tmp_path / "other.json").write_text('{"features": ["age"]}')
    (tmp_path / "text.json").write_text("hello")
    for name in ("trap.pt", "other.json", "text.json", "missing.pt"):
        with pytest.raises(ModelError, match="can't be used"):
            load(tmp_path / name)
    assert not (tmp_path / "sprung").exists()


@pytest.mark.parametrize(
    ("row", "problem"),
    [
        ("a.mp4,genuine,ann", "line 3.*label"),
        ("b.mp4,real,ann", "line 3.*no file"),
        ("a.mp4,real,", "group"),
    ],
)
def test_mistakes_in_the_list_are_found_before_the_work_starts(tmp_path, row, problem):
    (tmp_path / "a.mp4").touch()
    (tmp_path / "list.csv").write_text(f"path,label,group\na.mp4,fake,ann\n{row}\n")
    with pytest.raises(ModelError, match=problem):
        read_list(tmp_path / "list.csv")


def test_training_and_using_a_model_from_the_command_line(clip, tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(tmp_path)
    rows = [["path", "label", "group"]]
    for person in range(3):
        for kind, label in (("real", "real"), ("incoherent", "fake")):
            scene = {"kind": kind, "seconds": 6, "size": (320, 240), "seed": person}
            video = clip(f"{label}{person}.mp4", bpm=62 + 12 * person, **scene)
            rows.append([video, label, f"person {person}"])

    def write_list():
        with open("list.csv", "w", newline="") as file:
            csv.writer(file).writerows(rows)

    write_list()
    assert main(["train", "list.csv", "--out", "models/test"]) == 0
    said = capsys.readouterr().out
    assert "Read 6 of 6 videos" in said
    assert "Balanced accuracy" in said
    assert "The built-in rules on the same videos" in said

    assert main(["analyse", str(rows[1][0]), "--model", "models/test.json"]) == 0
    assert "Decided by a model" in capsys.readouterr().out
    assert main(["analyse", str(rows[1][0]), "--model", "nowhere.json"]) == 1
    assert "can't be used" in capsys.readouterr().err

    kept = {f: f.stat().st_mtime_ns for f in (tmp_path / "features").iterdir()}
    assert len(kept) == 6
    assert main(["train", "list.csv", "--kind", "forest"]) == 1
    assert "logistic, cnn" in capsys.readouterr().err
    logistic = ["--start-from", "models/test.json"]
    assert main(["train", "list.csv", "--kind", "cnn", *logistic]) == 1
    assert main(["train", "list.csv", *logistic]) == 1
    assert main(["train", "list.csv", "--kind", "cnn", "--out", "models/test.v2"]) == 0
    assert (tmp_path / "models" / "test.v2.pt").exists()
    assert {f: f.stat().st_mtime_ns for f in (tmp_path / "features").iterdir()} == kept

    # With one person's labels swapped, nothing learned from the others holds.
    rows[1][1], rows[2][1] = "fake", "real"
    write_list()
    assert main(["train", "list.csv", "--out", "models/weak"]) == 0
    assert "won't let this model decide" in capsys.readouterr().out
    assert main(["analyse", str(rows[1][0]), "--model", "models/weak.json"]) == 1
    assert "not clearly better than guessing" in capsys.readouterr().err
