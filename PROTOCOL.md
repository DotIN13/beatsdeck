# BeatsDeck Protocol v1

A small contract that makes **any** beat-integrated TED-style HTML drivable by the same API and the same Playwright renderer.

## Authoring conventions (HTML)

A talk is a `<main class="deck">` with `<section class="slide">` children. Include the shared runtime + styles:

```html
<link rel="stylesheet" href="../../beatsdeck/beatsdeck.css" />
<link rel="stylesheet" href="styles.css" />   <!-- your aesthetics -->
<script type="application/json" id="beatsdeck-meta">
{ "id":"mytalk", "title":"…", "source":"arXiv:…", "transcript":"transcript.md", "aspectRatio":"16:9" }
</script>
...
<script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"></script>
<script src="../../beatsdeck/beatsdeck.js"></script>
```

| attribute | on | meaning |
|---|---|---|
| `data-transition="fade-through\|push\|wipe\|zoom-blur\|mask-reveal\|none"` | `.slide` | how the deck cuts **into** this slide |
| `data-accent="cyan\|violet\|emerald\|amber\|rose"` | `.slide` | accent for veil/dots (your CSS maps it) |
| `data-label="…"` | `.slide` | chapter / dot label |
| `data-beat="id"` | any element(s) | a reveal group; elements sharing an id reveal together |
| `data-anim="fade-up\|fade-in\|stagger\|reveal-img"` | beat element | reveal style (default `fade-up`) |
| `data-split` | beat element | char-by-char headline reveal |
| `data-count` / `data-decimals` / `data-suffix` | any descendant | number that counts up when its beat plays |
| `data-ambient` | any element | continuous motion; frozen in record mode |
| `data-top` | any element | clicking it jumps to beat 0 |

**Beat order** = document order. The **first** `data-beat` group of every slide after the first becomes that slide's **transition beat** (it performs the page transition *and* reveals the headline). Beat ids must be globally unique and should match the transcript cues 1:1.

## Runtime API — `window.beatsdeck`

```
version            "1.0"
ready              Promise (resolves after fonts + build; also event 'beatsdeck:ready')
meta()             { id,title,subtitle,source,transcript,aspectRatio, totalBeats }
beats()            [{ index, id, kind:'reveal'|'transition', slideId, slideIndex, label }]
totalBeats         number
goToBeat(idOrIdx)  Promise<Beat>   // resolves when the beat is visually at rest
next() / prev() / reset()          // prev/reset snap; reset blanks the deck
currentBeat()      Beat
setMode('present'|'record')        // record: hide chrome/cursor, freeze [data-ambient], no auto-play
on(evt,cb) / off(evt,cb)           // 'beat' | 'slide' | 'done' | 'ready'
```
DOM events mirror the callbacks: `beatsdeck:beat | :slide | :done | :ready` (`event.detail` = Beat).

`goToBeat` advances one beat when the target is adjacent (the audio-sync case) and snaps otherwise. Without GSAP the runtime degrades to a static, scrollable page and a minimal API.

## Transcript (sidecar `transcript.md`)

Narration is authored in the talk's `transcript.md`, one block per beat, each preceded by an id-addressable cue:

```
<action beat="enter-results" note="cut to the payoff" />

> The on-screen narration spoken for this beat…
```

Cues must be 1:1 and in the same order as `beats()`. The renderer validates this before producing video.

## Rendering — `cli/render.mjs`

```
node cli/render.mjs <talk/index.html> [--out DIR] [--tts stub] [--width 1920] [--height 1080] [--fps 60]
```

Pipeline: serve repo root → open page → `await beatsdeck.ready` → `setMode('record')` →
read `beats()` + parse/validate sidecar transcript → **TTS** (pluggable; `cli/tts/<name>.mjs`, default `stub`
= silent clips sized by word count) → **record** each beat in real time (CDP `Page.startScreencast`,
on-screen time per beat = its audio length) → **compose** with ffmpeg → `out/talk.mp4`, `out/talk.vtt`,
`out/chapters.txt`, `out/manifest.json`.

### TTS adapter interface
`cli/tts/<name>.mjs` default-exports `async (segments) => [{ beat, duration, clip? }]`, where
`segments = [{ beat, text }]`. Return a per-beat narration `duration` (seconds) and optionally a `clip`
audio path. The stub estimates duration and emits silence so the whole pipeline runs offline.
