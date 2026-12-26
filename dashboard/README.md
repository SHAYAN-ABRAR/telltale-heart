# Video forensics dashboard

Was this video edited? The dashboard opens it in your browser, looks at every single frame, and shows where the file or its picture was changed. It is part of [Telltale Heart](../README.md): if the Python service of the main project is running, the dashboard also checks faces for a pulse.

**[Open the dashboard online](https://shayan-abrar.github.io/telltale-heart/)**, without installing anything. Your video stays in your browser there as well. Only the face check is missing, because it needs Python.

![The result of a video in which two seconds were covered with earlier footage. The player stands at frame 260 with a red frame and the label "60 frames shown before". On the timeline below, the copy is red and the place it was taken from is outlined. The panel on the right says "Signs of manipulation" and lists three findings, each with two frames as evidence.](../docs/forensics.png)

*In this clip two seconds were covered with earlier footage. The timeline marks the copy in red and outlines the place it was taken from. A click on a finding leads to its exact frame. [Where the clip comes from](#examples).*

Every number on the page is read or computed from the file you open. In the same browser, the same file always gives the same numbers, and what can't be measured is shown as "not judged", never as passed.

## Start

To run it yourself you need Node.js 22.13 or newer, and a current Chrome, Edge or Firefox.

```
cd dashboard
npm install
npm run build
npm start
```

Then open http://localhost:3000. Choose an MP4, MOV, WebM or MKV file, drop one anywhere on the page, or open one of the [examples](#examples). `npm install` warns about two ESLint plugins, which does no harm.

The face check is optional. Start its service in a second terminal, in the main folder of the project:

```
uv run telltale-heart serve --no-browser
```

The dashboard looks for it at `http://127.0.0.1:8000`. Set the environment variable `FORENSICS_API_URL` for `npm start` if it runs elsewhere.

It was built and tested on Windows 11 with Node.js 26, Chrome 158 and Firefox 162. Safari, macOS and Linux are untested.

## The pages

![The list of videos. Each row has a picture, the name, the result of the file, ten small bars for the ten checks, the result of the face and the date. The three examples follow below.](../docs/forensics-videos.png)

- **Videos** lists everything you have checked, newest first. The ten bars stand for the ten checks: the higher a bar, the more serious its result.
- **A result** has the player, the timeline and four tabs: the verdict with its findings, the metadata, the values of every frame, and the hash. Its address contains the hash of the video, so you can bookmark it.
- **Guide** explains the results, the checks and the keys.

Results stay in your browser until you remove them, with a few small pictures from each video. The videos themselves aren't stored. After a reload a saved result still has every value, but choose the video again if you want to play it. Nobody can open your results from another browser, so send the report instead.

One video is checked at a time. You can look at earlier results in the meantime.

## What happens to a file

| Step | What it does | Library |
|---|---|---|
| File type | reads the first bytes, whatever the name says | |
| SHA-256 | hashes the whole file, before the metadata and frames are read | [hash-wasm](https://github.com/Daninet/hash-wasm) |
| Metadata | codec, bitrate, frame rate, dates, names of software and devices | [mediainfo.js](https://mediainfo.js.org) |
| Frame index | time, duration, size and type of every frame | [mediabunny](https://mediabunny.dev) |
| Pixels | decodes every frame and measures brightness, change, grain and block edges | WebCodecs, through mediabunny |
| Face pulse | sends the file to the Python service, if it is connected | |

All of this except the last step runs in a web worker in your browser, so the file isn't uploaded. The page's security policy also forbids it to contact any other server. The Python service deletes the file right after the check. It runs on your computer too, but [sends Google statistics about its use](../README.md#privacy).

The player decodes frames itself instead of using a `<video>` element, because that one seeks to a time and shows whichever frame it lands on.

## What it checks

| Check | Raises an alarm when | Level |
|---|---|---|
| File type | the name and the content disagree | amber |
| Device and software | an editor, encoder or online platform left its name | amber |
| Dates | dates in the file are more than 5 minutes further apart than the video is long, and no time zone explains it | amber |
| Frame timing | a frame comes 1.5 times later than usual, or lies before the start, where players hide it | amber |
| Key frame rhythm | a key frame comes too early and no cut explains it | amber |
| Cuts and jumps | the picture changes 3 times more than anywhere within 12 frames, but the scene stays the same, or returns after a few foreign frames | red |
| Repeated footage | 12 or more moving frames appear twice | red |
| Grain | the fine grain changes by a fifth or more within one frame, without a cut, new light or movement | amber, or red if it changes back |
| Frozen frames | 3 or more frames change by less than a tenth of the usual | amber |
| Frame rate | a copy comes at a fixed interval | amber |

Red means that the picture itself shows an edit. Amber means that the file isn't as a camera leaves it. Grey notes, such as cuts between scenes, are normal in edited videos.

All limits are in [`lib/frame-checks.ts`](lib/frame-checks.ts). They compare a video only with itself, because no fixed value fits every camera and codec.

## Before you trust a result

- **"No manipulation found" is no proof.** The checks look for traces, and a careful edit leaves none.
- **They don't recognise generated video.** A clip that an AI made in one piece has no cuts, loops or missing frames. Only the face check says anything about that, and [it has limits of its own](../README.md#before-you-trust-a-verdict).
- **Amber is normal for anything downloaded.** Platforms encode every upload again, and their software leaves its name.
- **Metadata can be forged or removed** without leaving a trace.

This is what the checks found in seven real clips that were each manipulated in ten ways:

| Manipulation | Found |
|---|---|
| 5 foreign frames inserted | **7 of 7** |
| one frame replaced | **7 of 7** |
| two pieces joined without encoding again | **7 of 7** |
| half a second missing in the time stamps | **7 of 7** |
| a section compressed much harder before | **6 of 7** |
| a loop of up to 40 frames | **5 of 7** |
| 12 frozen frames | **5 of 7** |
| frame rate raised by a quarter with copies | **4 of 7** |
| up to a second cut out | **3 of 7** |
| 30 frames of another video inserted | 0 of 7, but always listed as two cuts |

What it missed were mostly places where little moves. An honest copy and a camera flash raised no alarm in any of the seven.

The limits were set with these seven clips, so expect less on others. For false alarms there was a separate test, with 36 everyday YouTube clips of up to ten seconds from the Kinetics dataset that had no influence on the limits. The checks on their frames gave one red result and five amber ones. The red one was right: the picture jumps from one attempt at a high jump to the next, because the time between them was cut out. Four of the amber ones were right as well: one frozen picture and three raised frame rates. The fifth was a sudden change in compression.

## Limits

- **Codecs:** Chrome decodes H.264, VP8, VP9 and AV1. HEVC needs a video card that supports it. For anything else, such as ProRes, you still get the hash, the metadata and the list of frames, and the page says that the pixels weren't measured.
- **Browsers:** Chrome on Android and Firefox on a computer hand over the pixels as RGB, so their numbers differ slightly from those of Chrome on a computer. The results held: on the 36 clips above, every check came to the same one in Firefox 162 and in a Chrome set up like an Android phone. Firefox on Android decodes nothing for a page, so use another browser there.
- **Length:** the pixels of the first 200,000 frames are measured, which is almost two hours at 30 frames a second. Repeats are searched in the first 20,000. A check that has seen only a part of the video doesn't pass it, but shows as "not judged".
- **Damaged files:** measuring ends at the first frame that can't be decoded. The viewer still shows the intact frames after it.
- **Speed:** a file of 770 MB with 14,160 frames took 68 seconds on the test computer. You can already step through it after 3.
- **Face check:** files up to 500 MB.

## Examples

| File | What was done to it | Original |
|---|---|---|
| `launch.mp4` | 4 seconds were taken out after second 5 | [Artemis II High Speed Launch Imagery](https://images.nasa.gov/details/KSC-20260401-MH-CSH01-0001-Artemis_III_Launch-M19183) |
| `liftoff.mp4` | seconds 8 to 10 were covered with a copy of seconds 4 to 6 | [Orion Camera View of Artemis II Liftoff](https://images.nasa.gov/details/art002m1200912222_Liftoff_1) |
| `hurricane.mp4` | nothing | [International Space Station Cameras Capture New Views of Hurricane Milton](https://images.nasa.gov/details/jsc2024m000173_International_Space_Station_Cameras_Capture_New_Views_Of_Hurricane_Milton_241008) |

All three are short parts of footage by NASA, made smaller, encoded again and without sound. The edits were made for this project. NASA's footage [may be used freely](https://www.nasa.gov/nasa-brand-center/images-and-media/) if it is named as the source. It has nothing to do with this project and doesn't endorse it.

## Report

**Export JSON** saves everything: hash, metadata, findings with frame, time and timecode, the limits used, and one column per measurement with a value for every frame. The field `schema` names the format. **Print report** makes a short version for paper or PDF.

Timecodes are `HH:MM:SS:FF`, counted from the first frame in the file. Frame numbers start at 0.

## Keys

| Key | Action |
|---|---|
| Space | play or pause |
| ← → | one frame back or forward, ten with Shift |
| ↑ ↓ | previous or next finding |
| Home, End | first or last frame |

Inside the inspector, ↑ ↓ Home and End scroll it instead.

## The online version

[GitHub Pages](https://shayan-abrar.github.io/telltale-heart/) serves the dashboard as plain files, without a server. That makes three differences:

- It doesn't check faces, and says so next to every result.
- GitHub [stores the IP address](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection) of every visitor for security.
- The security policy is part of the page instead of a header, so it covers the page but not its web worker.

[`pages.yml`](../.github/workflows/pages.yml) publishes it again whenever this folder changes on `main`, if the linter, the unit tests and the build succeed. It doesn't run the browser tests, so do that before you push.

To publish a copy under another name, change the path in [`online.env`](online.env), and choose "GitHub Actions" as the source under Settings, Pages. [`lib/site.ts`](lib/site.ts) holds what the pages need to know about the difference.

## The interface to the face check

[`services/forensicsApi.ts`](services/forensicsApi.ts) defines every type and state, and checks each answer before the page uses it. The page calls its own server, which passes the request on to `FORENSICS_API_URL`:

| Request | Body | Answer |
|---|---|---|
| `GET /api/health` | | `{"status": "ok"}` |
| `POST /api/analyse` | the video file | one JSON object per line: `queued`, `progress`, and at the end `report` or `error` |

Any other model can take its place if it speaks this format. Without a service the page says "Not assessed" and why. It never fills in a verdict.

By default only your own computer can open the dashboard. `npm start -- -H 0.0.0.0` opens it to your network without a password, and browsers decode video there only over HTTPS.

## Code

| Folder | Job |
|---|---|
| `workers/` | reads a file from start to end, one step after the other |
| `lib/` | measurements per frame (`metrics.ts`), rules (`frame-checks.ts`, `file-checks.ts`), verdict, report, player, and the stored results (`history.ts`) |
| `services/` | the interface to the face check |
| `components/`, `app/` | the pages, and the route to the Python service in `app/api/face` |
| `public/examples/` | the example videos and their pictures |

```
npm test
npm run lint
npm run build:online
npm run build
npm run test:e2e
```

`npm test` checks the measurements and rules on small computed films and takes five seconds. `npm run build:online` writes the online version to `out/`. It uses `.next/` on the way, so `npm run build` has to come after it. `npm run test:e2e` drives both versions in Chrome with real files in every format, which it first makes with FFmpeg. Every test frame carries its number in the picture, so the tests read from the screen which frame is really shown. It needs [uv](https://docs.astral.sh/uv/) and a `uv sync` in the main folder, and takes about two minutes, the first time a little longer.
