# XP Cursor Loop — Instagram Reel Requirements

A seamless looping reel. One Windows XP cursor opens an Explorer window, then multiplies. The cursors arrange windows and desktop folders into geometric patterns, and the chaos escalates until every cursor disappears. Then a fresh cursor hits reset, which brings the scene back to frame 1. Every action lands on a transient in the music.

## 1. Output format

| Item | Requirement |
|---|---|
| Aspect / size | 9:16, 1080×1920 |
| Frame rate | 30 fps |
| Length | **8 bars** of `take-some-time.mp3` at 86.13 BPM. Measured downbeat-to-downbeat: **22.36 s → 671 frames** |
| Container | MP4, H.264 + AAC, ready to upload to Instagram |
| Loop | The last frame must flow into the first with no visible jump. Audio must also loop cleanly, with no click at the seam (see §6) |
| Safe area | Keep key action out of the top 220 px and bottom 380 px, where IG UI (caption, buttons) sits |

8 bars is the smallest musically sensible phrase over 20 s. 4 bars would be only 11.1 s, and 16 bars would be 44.6 s.

## 2. Audio source and loop window

- Source: [assets/audio/take-some-time.mp3](assets/audio/take-some-time.mp3)
- Analysis: [assets/audio/take-some-time.analysis.json](assets/audio/take-some-time.analysis.json), produced by [scripts/analyze-audio.py](scripts/analyze-audio.py)
- **Chosen window (confirmed by the user): `downbeats[15]` → `downbeats[23]` (43.746 s → 66.107 s).** It is inside a full-energy section and has the densest strong snares of any candidate: 22 snare / 17 kick / 13 hat hits with strength ≥ 0.7. The clicks run on snares, so that density matters.
- Alternates from the analysis owner: 91.301 → 113.685 and 102.47 → 124.854 (only 8 and 6 strong snares), and 225.559 → 247.943. **Avoid** 186–223 s (breakdown, thin hats) and anything after 279 s (fade-out).
- Section boundaries are only accurate to about ±2 bars. Always cut on `downbeats[]`, never on `sections[]`.
- **Check before locking:** this window starts on a detected section boundary. Bars 15–16 may still carry the intro's quieter mids, so listen to the loop seam (bar 8 → bar 1) before committing. The section is also about 2 dB quieter in the mids than the 1:20–3:06 full section, so it sounds slightly thinner. The high snare count is partly because event strength is normalised across the whole track: hits stand out more against quieter pads. They are clear triggers, but not necessarily louder.
- The window must be configurable (start downbeat index + bar count) so it can be moved without touching the choreography.
- The analysis is final (confirmed by the session that produced it). Still, do not hard-code event times. Read them from the JSON at build time (§5).

## 3. Visual world

- Windows XP Luna look, built from [xp.css](xp.css) and [assets/](assets/): Bliss wallpaper, taskbar with a Start button and tray clock, and desktop icons (My Computer, My Documents, Recycle Bin).
- Cursors: [cursor-arrow](assets/cursor-arrow.svg), [cursor-hand](assets/cursor-hand.svg), [cursor-move](assets/cursor-move.svg), the resize cursors (`ns`, `ew`, `nwse`, `nesw`), [cursor-hourglass](assets/cursor-hourglass.svg), [cursor-busy](assets/cursor-busy.svg).
- Windows: Explorer windows with a title bar, min/max/close controls, an address bar, and folder contents.
- Folders: [icon-folder](assets/icon-folder.svg) and its variants, with "New Folder (n)" labels.
- Cursors are drawn at roughly 2.5× native size, so they read on a phone.

## 4. Choreography (bar by bar)

Beat positions are written as `bar.beat` (1-indexed, four beats per bar). Every bar must contain more simultaneous activity than the one before it.

| Bar | Phase | What happens |
|---|---|---|
| **1** | One cursor | The desktop is calm. A single arrow cursor drifts toward My Computer, moving in small steps on hats. It double-clicks the icon: the two clicks fall on the two strongest transients of beats 3–4, and the icon highlights on each click. |
| **2** | First window → duplicate | **2.1 (kick):** an Explorer window zoom-opens. **2.2–2.3:** the cursor "splits": a second cursor pops out of the first with a small overshoot. **2.3 (snare):** the clone double-clicks My Documents. **2.4:** a second window opens. |
| **3** | Moving windows | Each cursor grabs a title bar on a kick, drags it smoothly between hits, and drops it on a snare. By 3.4 the two windows sit mirror-symmetric around the vertical centre line. |
| **4** | Resizing into geometry | Cursors switch to resize cursors at window edges and corners. Each snare is one resize step. On 4.1, each cursor duplicates, giving 4 cursors and 4 windows. By 4.4 the windows form a clear figure: concentric frames or a 2×2 checker of nested rectangles. |
| **5** | Desktop folders | Cursors leave the windows and right-click the desktop. Each kick spawns a "New Folder". The folders build a shape (ring → grid). On 5.1 the cursors double again, to 8. Windows keep slowly rotating through layouts in the background, one step per downbeat. |
| **6** | Patterns + hourglasses | Folders re-arrange into a new shape on each snare (spiral, diamond, the logo's four window panes). Selection rectangles (marquee drag) sweep across the folders on hats. Cursors start flipping to **hourglasses**: one more flips on each hat. Windows cascade, each leaving a trail of duplicates. |
| **7** | Peak escalation | 16+ cursors, mostly hourglasses. Every detected transient spawns something: a window, a folder, a cursor clone, or a selection flash. Windows tile the full screen in a kaleidoscopic pattern. Busy cursors spin. **7.4:** the last strong hit freezes the scene for one 16th note. |
| **8** | Disappear → reset | **8.1–8.2:** cursors vanish one per transient (a quick decrescendo), and windows/folders collapse into the taskbar with the XP minimize animation. Collapsing or deleting is also fine, as long as the screen ends empty. **8.2:** the screen is the bare desktop. **8.3:** a single fresh arrow cursor slides in from off-screen and moves to a **Reset** control. Default control: the Turn Off Computer dialog with [Restart](assets/icon-restart.svg). **8.4 (last strong snare/kick of the loop):** click. The dialog dismisses, and the final frame matches frame 1 exactly. |

**Loop-closing rule:** the reset cursor in bar 8 is the same cursor that starts bar 1. The final cursor position and the bar-1 starting position must match, so the hand-off is invisible.

## 5. Sync rules

All timing comes from the analysis JSON, filtered to the loop window and re-zeroed to the window start.

**Event roles**

| Transient | Drives | Examples |
|---|---|---|
| Kick (`events.kick`) | Heavy/structural actions | open window, spawn folder, duplicate cursor, grab |
| Snare (`events.snare`) | Clicks and discrete state changes | click, drop, resize step, re-arrange, close |
| Hat (`events.hat`) | Light motion and texture | cursor nudge, highlight blink, hourglass flip, marquee flash |
| Downbeat (`downbeats`) | Phase changes and cursor-count doublings | the bar transitions in §4 |

**Timing**

- **Kick is noisy:** bass-line wobble gets detected, at about 4 hits per bar. Filter kick to strength ≥ 0.7. Alternatively, snap events to the 16th grid and only accept the strong steps of `pattern_16th`: kick on 16th steps 0, 2, 6, 9, 10, 12; snare on 2 and 6; hats on every even step.
- Every visible state change (a click, a spawn, a disappearance) lands on its event's frame (±1 frame at 30 fps).
- Motion between events eases (ease-out after a hit, ease-in before the next). Cursors must never move linearly at constant speed.
- An event's `strength` scales the size of its action: overshoot amount, flash brightness, number of things spawned.
- Escalation means more events get used as the bars go on. Bars 1–2 use only strong hits (strength ≥ 0.8). Bars 3–5 use ≥ 0.7. Bars 6–7 add the snapped 16th-grid steps, including the weaker ones.
- If a beat the choreography calls for has no detected event within ±1/16 note, fall back to the beat grid (`beats`) for that action.
- The choreography is written against roles and bar positions, never absolute seconds. A changed analysis or a moved window re-syncs with no edits.

## 6. Build pipeline

1. **Scene:** one HTML page (reuses `xp.css` + `assets/`), driven by a pure function `render(t)` of time. No real-time timers, so any frame can be rendered deterministically.
2. **Timeline:** a build step loads the analysis JSON, slices out the loop window, assigns events to the choreography slots in §4, and outputs a timeline (JSON) that `render(t)` reads.
3. **Preview:** the page plays in a browser in real time with the audio, for checking sync by ear.
4. **Render:** Playwright (already in devDependencies; see [scripts/shot.mjs](scripts/shot.mjs)) steps through `t = n/30` and screenshots each frame.
5. **Audio:** cut the window from the MP3 with ffmpeg, stretched or trimmed so it is exactly as long as the frame count. 671 frames = 22.367 s vs 22.361 s of audio, which needs a +0.03% stretch, inaudible. Apply a ~5 ms crossfade at the seam, so the loop has no click.
6. **Mux:** ffmpeg combines the frames and audio into an MP4 (H.264 `yuv420p`, AAC 44.1 kHz).

## 7. Acceptance criteria

- [ ] The video is 22.2–22.4 s long, 1080×1920 at 30 fps, and plays on Instagram.
- [ ] The post caption credits the track (CC BY 4.0 requires it): *"Take some time (to show some love)" by glaciære, CC BY 4.0*. See [assets/audio/CREDITS.md](assets/audio/CREDITS.md).
- [ ] Looping it 3× in a player shows no visual jump and no audible click at the seam.
- [ ] Frame 0 and the last frame are visually identical: the desktop with one cursor in the same spot.
- [ ] Every click, spawn, duplicate and disappearance is within 1 frame of its event, checked by stepping the preview with the audio waveform overlaid.
- [ ] Each of the 8 phases in §4 is recognizable, and activity clearly rises from bar 1 to bar 7.
- [ ] Re-running `analyze-audio.py`, then rebuilding, re-syncs with no choreography edits.

## 8. Open questions

- Reset control: XP "Restart" dialog (default), or a literal button labelled "Reset"?
- Should the IG version include a burned-in caption/title, or stay clean?
