# Deepfake detector

With every heartbeat, skin changes colour by about a tenth of a percent. On a real face the forehead and both cheeks change together, because one heart drives them. This app measures that pulse in a video, compares the three regions, and says whether they share it.

Videos are analysed on your computer. Uploads are deleted right after the analysis, and webcam frames are never stored.

One thing does go out: MediaPipe, the library that finds the face, sends Google statistics about its performance and use, but [no images](https://developers.google.com/edge/mediapipe/solutions/privacy). It has no setting to turn this off. The app works just as well with that connection blocked. Google asks you to tell the people who use your app, so the page mentions it.

## What to expect

- **"Real" is the strong answer.** It means a shared pulse was found.
- **Most ordinary video files end as "inconclusive".** Video compression erases the pulse, so its absence proves nothing. The app then says so instead of guessing.
- **"Deepfake" needs a nearly uncompressed file, or the webcam in good light**, because only there would a real pulse have shown up.
- **Don't film a screen with the webcam.** A video of a real person has usually lost its pulse, and the camera hides that it was compressed. In simulations with six real people, 4 of 12 such clips were called a deepfake.
- **A verdict is evidence, not proof.** Good face swaps can carry over the pulse of the video they were made from, and a real pulse can be too weak to see.

Don't use a verdict on its own to accuse anyone. The [measured results](#how-well-it-works) show why.

## Start

You need [uv](https://docs.astral.sh/uv/), and Chrome or Edge for the page.

```
uv sync
uv run deepfake-detector
```

The page opens at http://localhost:8000. Drop in an MP4, MOV or WebM file (up to 500 MB), or switch to the webcam. Ten seconds or more of a still, evenly lit face works best.

Without the page:

```
uv run deepfake-detector analyse clip.mp4
uv run deepfake-detector analyse clip.mp4 --json
```

This also reads AVI files such as those of UBFC-rPPG.

To try the app without a video of your own, `uv run python tests/synthetic_face.py clips` renders one head with a shared pulse and one without.

## How a verdict is made

1. **Face.** MediaPipe Face Mesh finds the face in every frame. Three regions follow it: forehead, left cheek, right cheek. Eyes, eyebrows and lips are cut out, and pixels that don't match the face's own skin colour (hair, beard, glare, a hand) are skipped.
2. **Pulse.** The average colour of each region becomes a wave in two ways, POS and CHROM. Both are built to cancel changes in light. The wave is detrended, filtered to 0.7–4.0 Hz (42–240 BPM) without delay, and evened out over a sliding window. Frames keep their true capture times. Reading stops once a video has shown a minute of readable face.
3. **Measurements.** Six numbers are taken from ten-second windows.

   | Check | Weight | Without a shared pulse | Real face |
   |---|---|---|---|
   | Regions pulse in step (correlation) | 45% | 0.10 | 0.50 |
   | Same heart rate everywhere (BPM apart) | 15% | 30 | 5 |
   | Pulse stands out (signal-to-noise ratio) | 15% | −1 dB | 6 dB |
   | Beat spacing matches | 10% | 28% apart | 15% apart |
   | One clear rhythm (spectral entropy) | 10% | 80% | 55% |
   | Natural rhythm (heart-rate variability) | 5% | 200 ms | 80 ms |

4. **Score.** Each check votes between "deepfake" and "real". 65 of 100 or more is real, provided the regions correlate by at least 0.3. 35 or less is deepfake. Anything between is inconclusive.
5. **Doubts.** Problems with the recording overrule the score.

   | Problem | Limit | Effect |
   |---|---|---|
   | Compression | under 2 bits per pixel | no "deepfake" |
   | Compressed earlier, then saved again | over 45% of the picture is exactly the same from frame to frame, which a camera's grain never is | no "deepfake" |
   | Noise at pulse rates | over 0.04% of brightness | no "deepfake" |
   | Head movement | over 0.1 face widths a second | no "deepfake" |
   | Low frame rate | under 15 a second | no "deepfake" |
   | Changing light | swings over 4 times more than the pulse wave | no "real" |
   | Too little to go on | under 5 readable seconds, under 10 frames a second, no face, or a face turned away, covered or too small | no verdict |

## How well it works

The weights and limits were chosen on recordings of 42 real people and 40 face swaps. These are the results on **other people**, whom the rules had never seen:

| Recordings | Real | Inconclusive | Deepfake |
|---|---|---|---|
| 8 real people, uncompressed webcam video (UBFC-rPPG) | **8** | 0 | 0 |
| 16 real people, compressed webcam video (MCD-rPPG) | **6** | 10 | 0 |
| 20 real people, YouTube clips (rtfs-10k) | **1** | 19 | 0 |
| 40 face swaps made from those clips (inswapper, uniface) | 1 | 39 | **0** |
| 64 simulated fakes: each region from another person's recording | 0 | 22 | **42** |
| 64 simulated fakes: pulse replaced by sensor noise | 0 | 9 | **55** |

The simulated fakes were made from the measurements of the 8 clean recordings.

What this shows:

- Finding a pulse works. The heart rate was within 3 BPM of a finger sensor for all 24 people with one, even where compression left the verdict open.
- No real person was called a deepfake. That held even with the bitrate hidden from the app, as if every clip had been saved again without loss.
- **It has not caught a real-world face swap.** The swaps available for testing were too compressed to judge, and one passed as real. No uncompressed swaps were available, so how it does on those is unknown.
- **People have to sit still.** Everyone in the webcam recordings does. In 17 of the 20 YouTube clips, where people talk, the head moved more than the limit allows.
- **Dark skin is not covered.** These datasets don't record skin tone, and a pulse is weaker on dark skin. As a stand-in, the pulse in the 8 clean recordings was weakened by calculation, giving 96 clips at each strength. At a third of the usual strength 86 clips were still called real and none a deepfake. At a quarter, 3 of the 96 were called a deepfake.

Compression matters more than anything else. This is how well the regions agree on the same six real people (1 is identical, unrelated regions give about 0):

| Encoding at 640×480 | Bits per pixel | Agreement | Called real |
|---|---|---|---|
| none | 24 | 0.76–0.92 | 6 of 6 |
| JPEG 100, as the webcam view sends it | 7 | 0.78–0.92 | 6 of 6 |
| H.264, CRF 4 | 2.3 | 0.67–0.87 | 6 of 6 |
| H.264, CRF 10 | 0.9 | 0.38–0.82 | 5 of 6 |
| H.264, CRF 18 | 0.07 | 0.15–0.64 | 2 of 6 |
| H.264, CRF 27 | 0.01 | 0.07–0.36 | 0 of 6 |

## Train a classifier

The rules need no training data. If you have labelled videos, a trained model can decide instead.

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

**On compressed video, expect no better than guessing.** That was the result for the YouTube clips of 40 people and their face swaps from the table above. Of 120 videos 109 were usable, and unseen people were judged correctly 54% of the time by `logistic` (95% range 46 to 62%) and 52% by `cnn` (43 to 61%). Guessing gives 50%. The app refuses a model whose range includes 50%, so that it never accuses anyone by coin toss.

| `--kind` | Learns from | Use it for |
|---|---|---|
| `logistic` (default) | the six measurements, with POS and with CHROM | up to a few hundred videos |
| `cnn` | the pulse waves themselves | many hundreds of videos or more |

To fine-tune a network on new videos, add `--kind cnn --start-from models/old.pt`. Its first training must not have included the people in your list, or the test result will look better than it is.

A model carries the recording quality it learned from. Outside that range the app won't let it call a face a deepfake.

### Which videos

- [FaceForensics++](https://github.com/ondyari/FaceForensics) has 1,000 real videos and several fakes of each. You request access with a form. Take the raw version if you can store it (about 500 GB), although YouTube had already compressed these videos before. `c23` needs only 10 GB but keeps little of the pulse. Each pair of people was swapped both ways, so both people and all their fakes form one group:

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

- Encode real and fake videos the same way. If the fakes are compressed harder, a model learns the compression instead of the pulse, and the command warns you.
- [UBFC-rPPG](https://sites.google.com/view/ybenezeth/ubfcrppg) has real faces with a recorded pulse and no fakes. Use it to check the heart rate, not to train.

On Windows, PyTorch from PyPI runs on the processor. That is enough for these models.

## Code

| Folder in `src/deepfake_detector` | Job |
|---|---|
| `vision/` | video files to frames, frames to skin colour per region |
| `signals/` | skin colour to pulse waves (`extraction.py`), waves to measurements (`features.py`) |
| `inference/` | measurements to a verdict: rules (`scoring.py`) or trained models (`classifier.py`, `network.py`) |
| `analysis.py` | joins the layers for uploads, webcam and command line |
| `training.py` | labelled videos to a tested model |
| `server/`, `web/` | HTTP and WebSocket interface, and the page (plain JavaScript, no build step) |

To add another kind of model, write a class with `fit`, `predict`, `save`, `load` and its own file `suffix`, and name it in `kinds()` in `classifier.py`. Training, `--kind` and `--model` then work with it.

```
uv run --group dev pytest -n 4
uv run --group dev ruff check
```

The tests render a 3D head whose skin pulses as weakly as real skin, encode it as video, and run everything on it. The page is tested in a real Chrome or Edge, including the webcam.

By default only your own computer can reach the server. `--host 0.0.0.0` opens it to your network without a password, and browsers allow the webcam only on `localhost` or over HTTPS. The webcam view sends up to 9 MB a second.

## Sources and licences

- Method: [Wang et al. 2017](https://doi.org/10.1109/TBME.2016.2609282) (POS), [de Haan and Jeanne 2013](https://doi.org/10.1109/TBME.2013.2266196) (CHROM), [Ciftci et al. 2020](https://doi.org/10.1109/TPAMI.2020.3009287) (FakeCatcher).
- Included files: MediaPipe's face model and canonical head (Apache 2.0), Atkinson Hyperlegible Next (SIL Open Font Licence, in `web/fonts`).
- Test recordings, not included: UBFC-rPPG (Bobbia et al. 2019, for research), [MCD-rPPG](https://huggingface.co/datasets/kyegorov/mcd_rppg) (Egorov et al. 2025, CC BY 4.0), [rtfs-10k](https://huggingface.co/datasets/key0303/rtfs-10k) (CC BY-SA 4.0).
