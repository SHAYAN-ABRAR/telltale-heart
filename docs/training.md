# Train a classifier

The built-in rules need no training data. If you have labelled videos, a trained model can decide instead.

```
uv sync --extra train
uv run deepfake-detector train list.csv
uv run deepfake-detector serve --model models/pulse.json
```

`list.csv` names the videos, relative to itself:

```
path,label,group
real/anna.mp4,real,anna
fake/anna_as_ben.mp4,fake,anna
```

**`group` decides whether you can trust the result.** Every fake must share the group of the real video it was made from. If the same person appears in several videos, they share one group. Whole groups are held out for testing, so the model is always tested on people it has not seen.

The command first tests the model that way five times and prints how many real and fake videos it recognised, with a 95% range. It shows what the built-in rules say about the same videos, then trains on everything and saves the model. Reading faces is the slow part (5 to 10 minutes for 120 clips of 10 to 30 seconds). It is kept in `features/`, so a second run takes seconds.

**On compressed video, expect no better than guessing.** That was the result for YouTube clips of 40 people and their face swaps (rtfs-10k). Of 120 videos 109 were usable, and unseen people were judged correctly 54% of the time by `logistic` (95% range 46 to 62%) and 52% by `cnn` (43 to 61%). Guessing gives 50%. The app refuses a model whose range includes 50%, so that it never accuses anyone by coin toss.

| `--kind` | Learns from | Use it for |
|---|---|---|
| `logistic` (default) | the six measurements, with POS and with CHROM | up to a few hundred videos |
| `cnn` | the pulse waves themselves | many hundreds of videos or more |

To fine-tune a network on new videos, add `--kind cnn --start-from models/old.pt`. Its first training must not have included the people in your list, or the test result will look better than it is.

A model carries the recording quality it learned from. Outside that range the app won't let it call a face a deepfake.

On Windows, PyTorch from PyPI runs on the processor. That is enough for these models.

## Which videos

Encode real and fake videos the same way. If the fakes are compressed harder, a model learns the compression instead of the pulse, and the command warns you.

[UBFC-rPPG](https://sites.google.com/view/ybenezeth/ubfcrppg) has real faces with a recorded pulse and no fakes. Use it to check the heart rate, not to train.

[FaceForensics++](https://github.com/ondyari/FaceForensics) has 1,000 real videos and several fakes of each. You request access with a form. Take the raw version if you can store it (about 500 GB), although YouTube had already compressed these videos before. `c23` needs only 10 GB but keeps little of the pulse. Each pair of people was swapped both ways, so both people and all their fakes form one group:

```python
import csv
from pathlib import Path

root, quality = Path("FaceForensics++"), "c0"  # the folder name can also be raw, c23 or c40
methods = ("Deepfakes", "Face2Face", "FaceSwap", "NeuralTextures", "FaceShifter")
fakes = [f for m in methods for f in root.glob(f"manipulated_sequences/{m}/{quality}/videos/*.mp4")]
pair = {p: "_".join(sorted(f.stem.split("_"))) for f in fakes for p in f.stem.split("_")}
with open(root / "list.csv", "w", newline="") as file:
    rows = csv.writer(file)
    rows.writerow(["path", "label", "group"])
    for video in root.glob(f"original_sequences/youtube/{quality}/videos/*.mp4"):
        rows.writerow([video.relative_to(root), "real", pair.get(video.stem, video.stem)])
    for video in fakes:
        rows.writerow([video.relative_to(root), "fake", pair[video.stem.split("_")[0]]])
```

## Another kind of model

Write a class with `fit`, `predict`, `save`, `load` and its own file `suffix`, and name it in `kinds()` in `inference/classifier.py`. Training, `--kind` and `--model` then work with it.
