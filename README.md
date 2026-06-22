# NEXUS :: Hand Gesture Puzzle Game

A fully browser-based, gesture-controlled jigsaw puzzle with a sci-fi HUD,
built with vanilla HTML/CSS/JS + MediaPipe Hands.

## Run it

Because the page requests webcam access and loads MediaPipe from a CDN,
serve it over `http://localhost` (or `https`) rather than `file://`:

```bash
cd project
python3 -m http.server 8080
# open http://localhost:8080
```

Opening `index.html` directly usually also works in modern browsers, but a
local server avoids camera-permission quirks in some browsers.

## Controls (gestures, shown on first launch)

| Gesture            | Action                         |
|---------------------|---------------------------------|
| 🤏 Pinch (thumb+index) | Grab nearest puzzle piece, drag it |
| 🖐 Open palm         | Release the held piece          |
| ✊ Fist               | Rotate the held piece 90°       |
| 🤏🤏 Two-hand pinch   | Zoom the puzzle board           |
| ⟸ / ⟹ Swipe          | Previous / next puzzle image    |

A piece snaps into place (with a sound + particle burst) when released
close enough to its correct slot and at 0° rotation.

## Structure

```
/project
├── index.html      - DOM, HUD layout, overlays/panels, CDN script tags
├── style.css       - neon cyan/green sci-fi HUD styling, responsive rules
├── script.js       - camera + MediaPipe Hands, gesture recognition,
│                     puzzle slicing/shuffle/snap logic, HUD/FX/audio,
│                     localStorage save/leaderboard/achievements
├── assets/         - reserved for extra UI art
├── sounds/         - reserved (current build synthesizes SFX with WebAudio,
│                     no files needed — drop .mp3/.wav here and wire them
│                     into AudioFX in script.js if you prefer sampled audio)
├── images/         - drop your own puzzle images here, or use the in-app
│                     "Upload Image" button (procedurally generated
│                     gradient images are used as the default gallery so the
│                     game runs with zero external assets)
└── mediapipe/      - reserved for a self-hosted copy of @mediapipe/hands
                      if you need fully offline use; index.html currently
                      pulls camera_utils/drawing_utils/hands from jsDelivr.
```

## Notes / extension points

- **Gesture thresholds** (pinch distance, drag smoothing) are tunable live
  in the Settings panel.
- **AI helper**: toggle "AI Ghost Helper" in Settings to show a dashed
  outline of a held piece's correct slot, or press the HINT button to
  flash a random unsolved piece's target slot.
- **Leaderboard / achievements / autosave** all use `localStorage` and
  persist across reloads; "RESET SAVE DATA" clears them.
- Swap the gradient-based `buildDefaultGallery()` images for real photos by
  dropping files in `/images` and loading them the same way the upload
  handler does.
