# Telltale Heart

**A deepfake detector that looks for the heartbeat in a face.** It is named after Edgar Allan Poe's *The Tell-Tale Heart*, in which a heartbeat gives the culprit away.

With every heartbeat your skin changes colour by about a tenth of a percent. You can't see it, but a camera can. On a real face it happens everywhere at once, because one heart drives it all. This app finds that pulse in a video, checks whether the face shares it, and shows where it is missing.

**Try it online:** the [forensics dashboard](https://shayan-abrar.github.io/telltale-heart/) checks a video for cuts and repeated footage in your browser. The heartbeat check needs Python, so [install the app](#quick-start) for that.

![One recording of a real person, shown three times with 77 small lights spread over the face. In the original, 75 lights are on and blink together. In the simulated deepfake all are off. In the simulated lip-sync fake 39 are on, and all of those around the mouth and chin are off.](docs/pulse-map.gif)

*The pulse map in the app. A light is on, and blinks with the heart, where that patch of skin beats with the rest of the face. All three are the same recording of a [real person](#sources-and-licences). In the two simulated fakes, random flicker replaces the heartbeat. You can't see the difference, but the app can.*

## What it does

- **Gives a verdict with its reasons.** Real, deepfake or inconclusive, from six measurements you can check one by one.
- **Shows where a face is fake.** A lip-sync fake repaints the mouth and leaves the rest alone, so the forehead and cheeks still share a real pulse. The pulse map covers the whole face and goes dark around the mouth.
- **Works on video files and live on your webcam.**
- **Checks the file as well.** The separate [forensics dashboard](dashboard/README.md) looks at every frame for cuts, loops and foreign frames, reads the metadata, keeps a list of your results and writes reports.
- **Says when it can't know.** Video compression erases the pulse. The app notices and answers "inconclusive" instead of guessing.
- **Runs on your computer.** Your video never leaves it ([privacy](#privacy)). No training data is needed, but you can [train a model](docs/training.md) on your own videos.

![The dashboard: the video with outlined regions and the pulse map, the verdict "Real" with six measurements, the pulse waves of forehead and cheeks, their heart-rate spectrum, and a matrix that compares the regions.](docs/dashboard.png)

## Quick start

You need [uv](https://docs.astral.sh/uv/), and Chrome or Edge for the page.

```
git clone https://github.com/SHAYAN-ABRAR/telltale-heart.git
cd telltale-heart
uv sync
uv run telltale-heart
```

The page opens at http://localhost:8000. Drop in an MP4, MOV or WebM file (up to 500 MB), or switch to the webcam. Ten seconds or more of a still, evenly lit face works best.

No video at hand? This makes three clips of a rendered head to try: real, deepfake and lip-sync fake.

```
uv run python tests/synthetic_face.py clips
```

Without the page, which also reads AVI files such as those of UBFC-rPPG:

```
uv run telltale-heart analyse clip.mp4
uv run telltale-heart analyse clip.mp4 --json
```

It was built and tested on Windows 11 with Python 3.14. macOS, Linux, Firefox and Safari are untested.

## Before you trust a verdict

- **"Real" is the strong answer.** It means the forehead and cheeks share a pulse.
- **"Real" doesn't cover the mouth.** If the pulse map is dark there, the summary says that the lips could still be fake.
- **Most ordinary video files end as "inconclusive".** Compression erases the pulse, so its absence proves nothing.
- **"Deepfake" needs a nearly uncompressed file, or the webcam in good light**, because only there would a real pulse have shown up.
- **Don't film a screen with the webcam.** A video of a real person has usually lost its pulse, and the camera hides that it was compressed. In simulations with six real people, 4 of 12 such clips were called a deepfake.
- **A verdict is evidence, not proof.** Good face swaps can carry over the pulse of the video they were made from, and a real pulse can be too weak to see.

Don't use a verdict on its own to accuse anyone. The [measured results](#how-well-it-works) show why.

## How it works

```mermaid
flowchart LR
    video["Video file<br>or webcam"] --> mesh["Face Mesh<br>follows the face"]
    video --> doubts["Compression, noise,<br>light, movement"] --> verdict["Real, deepfake<br>or inconclusive"]
    mesh --> regions["Forehead and<br>both cheeks"] --> waves["Pulse waves<br>(POS and CHROM)"] --> checks["Six checks"] --> verdict
    mesh --> patches["77 small patches"] --> map["Pulse map"]
    waves --> map
```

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

### The pulse map

The verdict rests on three large regions, because averaging a lot of skin is what makes the pulse visible. That leaves a blind spot. A lip-sync fake changes the mouth, and the three regions still share the pulse of the real person. The app would call the third face at the top "Real" and leave it at that.

So it also reads 77 small patches that cover the face, and compares the pulse of each with the regions it does *not* belong to. A patch shares even the noise of its own region, so a match there would prove nothing. A light is on from a correlation of 0.35. If the verdict is "Real" but most lights beside and below the lips are off, the summary warns you. The verdict stays the same.

How to read it:

- **A light that is on means something.** When patches were compared with the pulse of another person, 0.6% got that far.
- **A light that is off proves little in a poor recording**, because small patches are noisier than large regions. In uncompressed webcam video of eight people sitting still, 65 to 100% of the lights were on. In two compressed clips, also of people sitting still, it was 76 of 77 and 23 of 74. In 11 of 16 compressed webcam recordings of real people, no more than one light in twenty was. The app tells you when the recording may be the reason.
- **A few lights can be chance.** On a rendered face without any pulse, 4 to 19% came on.
- **A dark mouth can be a false alarm, even in a good recording.** The app wrongly warned about the lips of one of the eight people above, and of a person in another recording. Both have beards, and hair has no pulse.
- **No real lip-sync fake was available for testing.** The dark mouth has only been shown on a rendered head and in the simulation at the top.

## How well it works

The weights and limits were chosen on recordings of 42 real people and 40 face swaps. These are the results on **other people**, whom the rules had never seen:

| Recordings | Real | Inconclusive | Deepfake |
|---|---|---|---|
| 8 real people, uncompressed webcam video (UBFC-rPPG) | **8** | 0 | 0 |
| 16 real people, compressed webcam video (MCD-rPPG) | **6** | 10 | 0 |
| 2 real people, compressed demo clips (MIT) | **2** | 0 | 0 |
| 4 real people talking, uncompressed video calls (xiph.org) | 0 | 4 | 0 |
| 20 real people, YouTube clips (rtfs-10k) | **1** | 19 | 0 |
| 40 face swaps made from those clips (inswapper, uniface) | 1 | 39 | **0** |
| 64 simulated fakes: each region from another person's recording | 0 | 22 | **42** |
| 64 simulated fakes: pulse replaced by sensor noise | 0 | 9 | **55** |

The simulated fakes were made from the measurements of the 8 clean recordings.

What this shows:

- Finding a pulse works. The heart rate was within 3 BPM of a finger sensor for all 24 people with one, even where compression left the verdict open.
- No real person was called a deepfake. That held even with the bitrate hidden from the app, as if every clip had been saved again without loss.
- **It has not caught a real-world face swap.** The swaps available for testing were too compressed to judge, and one passed as real. No uncompressed swaps were available, so how it does on those is unknown.
- **People have to sit still.** In 17 of the 20 YouTube clips, where people talk, the head moved more than the limit allows. In the uncompressed video calls two of the four people scored like a deepfake, and only the limits on movement and noise kept the verdict open.
- **Dark skin is not covered.** The datasets don't record skin tone, and a pulse is weaker on dark skin. One of the two MIT clips shows darker skin and was called real, which is far too little to go on. As a stand-in, the pulse in the 8 clean recordings was weakened by calculation, giving 96 clips at each strength. At a third of the usual strength 86 clips were still called real and none a deepfake. At a quarter, 3 of the 96 were called a deepfake.

Compression matters more than anything else. This is how well the regions agree on the same six real people (1 is identical, unrelated regions give about 0):

| Encoding at 640×480 | Bits per pixel | Agreement | Called real |
|---|---|---|---|
| none | 24 | 0.76–0.92 | 6 of 6 |
| JPEG 100, as the webcam view sends it | 7 | 0.78–0.92 | 6 of 6 |
| H.264, CRF 4 | 2.3 | 0.67–0.87 | 6 of 6 |
| H.264, CRF 10 | 0.9 | 0.38–0.82 | 5 of 6 |
| H.264, CRF 18 | 0.07 | 0.15–0.64 | 2 of 6 |
| H.264, CRF 27 | 0.01 | 0.07–0.36 | 0 of 6 |

## Privacy

Videos are analysed on your computer. Uploads are deleted right after the analysis, and webcam frames are never stored.

One thing does go out: MediaPipe, the library that finds the face, sends Google statistics about its performance and use, but [no images](https://developers.google.com/edge/mediapipe/solutions/privacy). It has no setting to turn this off. The app works just as well with that connection blocked. Google asks you to tell the people who use your app, so the page mentions it.

By default only your own computer can reach the server. `--host 0.0.0.0` opens it to your network without a password, and browsers allow the webcam only on `localhost` or over HTTPS. The webcam view sends up to 9 MB a second.

## Code

| Folder in `src/telltale_heart` | Job |
|---|---|
| `vision/` | video files to frames, frames to skin colour per region and patch |
| `signals/` | skin colour to pulse waves (`extraction.py`), waves to measurements (`features.py`) and to the map (`pulse_map.py`) |
| `inference/` | measurements to a verdict: rules (`scoring.py`) or trained models (`classifier.py`, `network.py`) |
| `analysis.py` | joins the layers for uploads, webcam and command line |
| `training.py` | labelled videos to a tested model |
| `server/`, `web/` | HTTP and WebSocket interface, and the page (plain JavaScript, no build step) |

```
uv run --group dev pytest -n 4
uv run --group dev ruff check
```

The tests render a 3D head whose skin pulses as weakly as real skin, encode it as video, and run everything on it. The page is tested in a real Chrome or Edge, including the webcam. That takes about two minutes.

## Sources and licences

- This project: [MIT licence](LICENSE).
- Method: [Wang et al. 2017](https://doi.org/10.1109/TBME.2016.2609282) (POS), [de Haan and Jeanne 2013](https://doi.org/10.1109/TBME.2013.2266196) (CHROM), [Ciftci et al. 2020](https://doi.org/10.1109/TPAMI.2020.3009287) (FakeCatcher).
- Included files that keep their own licences: MediaPipe's face model and canonical head ([Apache 2.0](src/telltale_heart/vision/face_landmarker.LICENSE.txt)), Atkinson Hyperlegible Next ([SIL Open Font Licence](src/telltale_heart/web/fonts/LICENSE.txt)).
- Person in the pictures: from the public sample of Vital Videos ([Toye 2023](https://arxiv.org/abs/2306.11891)), whose author allows pictures of this participant to be published. The MIT licence doesn't cover these pictures.
- Example videos of the forensics dashboard: NASA ([sources](dashboard/README.md#examples)).
- Test recordings, not included: UBFC-rPPG (Bobbia et al. 2019, for research), [MCD-rPPG](https://huggingface.co/datasets/kyegorov/mcd_rppg) (Egorov et al. 2025, CC BY 4.0), [rtfs-10k](https://huggingface.co/datasets/key0303/rtfs-10k) (CC BY-SA 4.0), [MIT's video magnification clips](https://people.csail.mit.edu/mrub/evm/) (Wu et al. 2012), a [VitalLens sample](https://github.com/Rouast-Labs/vitallens-python/tree/main/examples) (Rouast Labs, MIT licence), [xiph.org test media](https://media.xiph.org/video/derf/).
