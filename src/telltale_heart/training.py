"""Trains a classifier on labelled videos and tests it on people it has not seen.

The videos are listed in a CSV file with a header and these columns:

    path   the video, relative to the CSV file
    label  real or fake
    group  who is in it; a fake belongs to the group of the video it was made from
"""

import copy
import csv
import hashlib
import os
from collections.abc import Callable, Sequence
from concurrent.futures import ProcessPoolExecutor, as_completed
from dataclasses import asdict, dataclass, fields
from pathlib import Path

import numpy as np
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold

from .analysis import Quality, build_report, quality, read_pulses, read_samples
from .inference.classifier import ModelError, Windows, beats_guessing, kinds, load
from .vision import face
from .vision.face import REGIONS, Sample
from .vision.video import VideoError, VideoInfo

FOLDS = 5
WORKERS = max(1, (os.cpu_count() or 4) // 4)  # each keeps a few cores busy


@dataclass(frozen=True)
class Clip:
    path: Path
    real: bool
    group: str


@dataclass
class Example:
    """A clip that could be read, ready to learn from."""

    clip: Clip
    windows: Windows
    quality: Quality
    ruling: str  # what the built-in rules make of it


def train(
    listing: Path,
    out: Path,
    kind: str = "logistic",
    start_from: Path | None = None,
    cache: Path = Path("features"),
    say: Callable[[str], None] = print,
) -> dict:
    """Tests on held-out groups, then trains on everything and saves the model to `out`."""
    # Reading faces can take hours, so whatever would stop the training later stops it here.
    if kind not in kinds():
        raise ModelError(f"There is no kind {kind!r}. Choose from: {', '.join(kinds())}.")
    blank = load(start_from) if start_from else kinds()[kind]()
    if start_from and not (kind == "cnn" and isinstance(blank, kinds()[kind])):
        raise ModelError("Only a cnn can start from an earlier model, which must be a cnn too.")
    clips = read_list(listing)
    _splits(clips)

    examples = read_examples(clips, cache, say)
    rounds = _splits([e.clip for e in examples])
    real = np.array([e.clip.real for e in examples])
    windows = Windows.join([e.windows for e in examples])
    owner = np.repeat(np.arange(len(examples)), [len(e.windows) for e in examples])

    def fitted(chosen: np.ndarray):
        model = copy.deepcopy(blank)
        rows = np.isin(owner, chosen)
        model.fit(windows[rows], real[owner[rows]])
        return model

    say("Testing on people the model has not seen...")
    chance = np.full(len(examples), np.nan)
    for seen, unseen in rounds:
        model = fitted(seen)
        for i in unseen:
            chance[i] = model.predict(windows[owner == i]).mean()  # the windows vote
    result = _judge(real, chance, np.array([e.clip.group for e in examples]))
    for line in _summary(result, examples):
        say(line)

    model = fitted(np.arange(len(examples)))
    seen = {f.name: [getattr(e.quality, f.name) for e in examples] for f in fields(Quality)}
    # Outside the quality it learned from, a model can't be trusted to call a face fake.
    limits = Quality(
        **{k: float(np.percentile(v, 5 if k == "bits_per_pixel" else 95)) for k, v in seen.items()}
    )
    model.info = {"kind": kind, **result, "limits": asdict(limits)}
    if out.suffix != model.suffix:  # added, not replaced: a name such as ffpp.v2 stays whole
        out = out.with_name(out.name + model.suffix)
    out.parent.mkdir(parents=True, exist_ok=True)
    model.save(out)
    say(f"Saved {out}")
    return model.info


def read_list(path: Path) -> list[Clip]:
    """Reads and checks the list of videos."""
    clips = []
    with path.open(newline="", encoding="utf-8-sig") as file:
        for number, row in enumerate(csv.DictReader(file), 2):
            name, label, group = ((row.get(k) or "").strip() for k in ("path", "label", "group"))
            if label.lower() not in ("real", "fake") or not group:
                raise ModelError(f"{path}, line {number}: needs a label (real or fake) and a group")
            if not (path.parent / name).is_file():
                raise ModelError(f"{path}, line {number}: there is no file {name!r}")
            clips.append(Clip(path.parent / name, label.lower() == "real", group))
    return clips


def read_examples(clips: Sequence[Clip], cache: Path, say=print) -> list[Example]:
    """Reads the faces in all clips. `cache` keeps finished ones, so a stopped run resumes."""
    cache.mkdir(parents=True, exist_ok=True)
    examples, problems = [None] * len(clips), []
    with ProcessPoolExecutor(WORKERS) as pool:
        jobs = {pool.submit(_example, clip, cache): i for i, clip in enumerate(clips)}
        for done, job in enumerate(as_completed(jobs), 1):
            i = jobs[job]
            examples[i], problem = job.result()
            problems += [f"{clips[i].path.name}: {problem}"] if problem else []
            if done % 10 == 0 or done == len(clips):
                say(f"Read {done} of {len(clips)} videos")
    for problem in problems:
        say(f"  Left out {problem}")
    return [e for e in examples if e]


def _example(clip: Clip, cache: Path) -> tuple[Example | None, str]:
    try:
        samples, video = _read(clip.path, cache)
    except VideoError as error:
        return None, str(error)
    pulses = read_pulses(samples)
    windows = Windows.of(pulses) if pulses else []
    if not len(windows):
        return None, "no face stays readable for long enough"
    ruling = build_report(samples, video)["verdict"]
    return Example(clip, windows, quality(samples, pulses, video), ruling), ""


def _read(path: Path, cache: Path) -> tuple[list[Sample], VideoInfo]:
    """The face in every frame, from the cache if this file was read before."""
    facts = path.stat()
    key = hashlib.sha256(f"{path.resolve()}|{facts.st_size}|{facts.st_mtime_ns}|".encode())
    key.update(Path(face.__file__).read_bytes())  # a change to the regions means reading again
    stored = cache / f"{key.hexdigest()[:24]}.npz"
    if not stored.exists():
        found = list(read_samples(path))
        samples, video = [s for s, _ in found], found[-1][1]
        empty = ("",) * len(REGIONS)
        partial = stored.with_name(f"{stored.stem}.partial.npz")
        np.savez(
            partial,
            t=[s.t for s in samples],
            colour=[s.colour for s in samples],
            states=[s.states or empty for s in samples],
            centre=[s.centre for s in samples],
            still=[s.still for s in samples],
            bits_per_pixel=video.bits_per_pixel or np.nan,
        )
        partial.replace(stored)  # so an interrupted run never leaves half a file behind
    with np.load(stored) as d:
        columns = [d[name].tolist() for name in ("t", "states", "centre", "still")]
        samples = [
            Sample(t, colour, tuple(states) if states[0] else (), None, tuple(centre), still)
            for colour, t, states, centre, still in zip(d["colour"], *columns, strict=True)
        ]
        return samples, VideoInfo(None, float(d["bits_per_pixel"]))


def _splits(clips: Sequence[Clip]):
    """Rounds in which every group is held out once, and no group is on both sides."""
    real, groups = np.array([c.real for c in clips]), [c.group for c in clips]
    fewest = min(len({c.group for c in clips if c.real == side}) for side in (True, False))
    if fewest >= 2:
        folds = StratifiedGroupKFold(min(FOLDS, fewest), shuffle=True, random_state=0)
        rounds = list(folds.split(real, real, groups))
        if all(len(set(real[seen])) == 2 for seen, _ in rounds):
            return rounds
    raise ModelError("There are too few groups. Add real and fake videos of more people.")


def _judge(real: np.ndarray, chance: np.ndarray, groups: np.ndarray) -> dict:
    """How well unseen videos were recognised, and how far luck could have moved that."""
    right = (chance >= 0.5) == real

    def balanced(rows):  # real and fake count the same, however many there are of each
        sides = [right[rows][real[rows] == side] for side in (True, False)]
        return float(np.mean([s.mean() for s in sides if len(s)]))

    names, rng = np.unique(groups), np.random.default_rng(0)
    members = [np.flatnonzero(groups == name) for name in names]
    draws = [
        balanced(np.concatenate([members[i] for i in rng.integers(len(names), size=len(names))]))
        for _ in range(1000)
    ]
    return {
        "real": int(real.sum()),
        "fake": int((~real).sum()),
        "groups": len(names),
        "real_right": int(right[real].sum()),
        "fake_right": int(right[~real].sum()),
        "balanced_accuracy": balanced(np.arange(len(real))),
        "range": [float(p) for p in np.percentile(draws, (2.5, 97.5))],
        "auc": float(roc_auc_score(real, chance)),
    }


def _summary(result: dict, examples: Sequence[Example]) -> list[str]:
    low, high = (100 * p for p in result["range"])
    lines = [
        f"  Real videos recognised: {result['real_right']} of {result['real']}",
        f"  Fake videos recognised: {result['fake_right']} of {result['fake']}",
        f"  Balanced accuracy: {100 * result['balanced_accuracy']:.0f}%"
        f" (95% range {low:.0f} to {high:.0f}%, guessing gives 50%). AUC {result['auc']:.2f}",
    ]
    if not beats_guessing(result):
        lines.append(
            "  That is not clearly better than guessing, so the app won't let this model decide."
            " More videos or less compressed ones may help."
        )
    lines.append("The built-in rules on the same videos:")
    for side, name in ((True, "Real"), (False, "Fake")):
        rulings = [e.ruling for e in examples if e.clip.real == side]
        counts = ", ".join(f"{rulings.count(v)} {v}" for v in ("real", "deepfake", "inconclusive"))
        lines.append(f"  {name} videos called: {counts}")
    bits = [
        np.median([e.quality.bits_per_pixel for e in examples if e.clip.real == side])
        for side in (True, False)
    ]
    if max(bits) > 1.5 * min(bits):
        lines.append(
            f"Careful: real videos have {bits[0]:.3f} bits per pixel and fakes {bits[1]:.3f}. The"
            " model may have learned the compression, not the pulse. Encode both the same way."
        )
    return lines
