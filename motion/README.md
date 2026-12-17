# Motion Reels (HTML motion graphics → MP4)

Premium Reels are built as HTML pages with a deterministic timeline and captured frame by frame in Chromium, then encoded with ffmpeg.
No Higgsfield, no stock footage: everything on screen is typography, UI cards and vector icons.

| File | What it does |
|---|---|
| `reels/*.html` | One page per Reel. It exposes `window.render(t)`, `window.TOTAL` and `window.READY`. Script lines live in `LINES` at the top. |
| `capture.cjs` | `node motion/capture.cjs REEL.html OUT.mp4 [--frames 2,9.5] [--timing timing.json] [--audio vo.wav]`: 1080×1920, 30 fps, H.264. `--frames` writes PNG stills for checking. |
| `sync.cjs` | `node motion/sync.cjs REEL.html vo.wav timing.json`: finds each spoken line in a voiceover (silence detection) and writes the timing the page uses, so captions, cards and scene changes follow the voice. |
| `fonts/` | Instrument Serif Italic (SIL Open Font License, see `InstrumentSerif-OFL.txt`). Inter comes from `assets/fonts/`. |

Needs Playwright with Chromium (pre-installed in Claude Code cloud sessions) and ffmpeg.

## Style rules (learned from the reference Reel and the motion-grade-editor skill)
- One chapter per idea, about 3–7 s. Each chapter has a bold sans-serif headline with an *italic serif* second line, one animated UI card, and a context chip at the top.
- Hook in the first 1.5 s. Motion is eased, with springs that overshoot slightly. One effect at a time. Scenes change with a feed-style swipe up.
- Word-by-word captions with the current word in a teal pill. Keep everything inside the safe zone: y 250–1450 and x 60–1020.
- Continuity element: the teal "smile line" progress arc along the bottom.
- Make original designs in a genre, never a copy of another account's Reel.
- No invented metrics in mock UI: no fake follower, like or view counts.
- Provisional palette: navy `#13233F`, deep `#0B1730`, cream `#F4F1EA`, teal `#2FD3C4` / `#0F7F73`, coral `#FF7A6B`. Swap these once the official brand assets arrive.

## Voiceover workflow
1. The person records the script in a quiet room on a phone (voice memo), reading one line at a time with about a 1-second pause between lines.
2. `node motion/sync.cjs motion/reels/NAME.html vo.m4a timing.json` (check the printed lines match).
3. `node motion/capture.cjs motion/reels/NAME.html out.mp4 --timing timing.json --audio vo.m4a`
4. QC: contact sheet, safe zones, captions in time with the voice. Then upload to the Drive folder *Firas Digital – Instagram Reels* and link it in the sheet.
