# BeatsDeck narration — vLLM-Omni (Qwen3-TTS + CosyVoice3)

Real speech for the talk, served by **vLLM-Omni** (the official omni-modality serving
framework, rebased on the newest vLLM with Blackwell/RTX-50xx support). It exposes the
standard OpenAI **`/v1/audio/speech`** API, so the Windows renderer just POSTs text.

vLLM doesn't run on Windows — the GPU stack lives in **WSL2 (Ubuntu)**; the renderer stays on Windows.

```
 Windows                                   WSL2 (Ubuntu, RTX 5070)
 ───────                                   ──────────────────────
 render.mjs --tts qwen3-tts   ──HTTP──▶    vllm serve … --omni   (Qwen3-TTS,  :8091)
 render.mjs --tts cosyvoice3  ──HTTP──▶    vllm serve … --omni   (CosyVoice3, :8092)
   _omni_speech.mjs (adapter) ◀──wav───      OpenAI /v1/audio/speech
```

## Option A — Docker (recommended)

```bash
docker pull vllm/vllm-omni:v0.22.0                            # once
bash beatsdeck/cli/tts/serve_vllm_omni_docker.sh qwen3        # Qwen3-TTS,  :8091 (detached)
bash beatsdeck/cli/tts/serve_vllm_omni_docker.sh cosyvoice3   # CosyVoice3, :8092
docker logs -f beatsdeck-tts        # watch for "Application startup complete"
docker rm -f beatsdeck-tts          # stop
```
Needs Docker with `--gpus all` (NVIDIA container toolkit; `docker info` shows `cdi: nvidia.com/gpu=all`).
Models cache in `~/.cache/huggingface` (mounted in). Versions are pinned by the image — no dependency
wrangling. Then render on Windows (step 3 below).

## Option B — Python venv (one-time setup, in WSL)
```bash
wsl
bash /mnt/d/dotty-projects/scratch/beatsdeck/cli/tts/setup_vllm_omni.sh
```
Creates `~/vllm-omni-env/.venv` with vLLM-Omni + torch cu128. Models download on first serve.

## 2. Start a TTS server (in WSL) — pick the voice engine
```bash
# Qwen3-TTS — preset English voices, no reference clip needed (port 8091)
bash beatsdeck/cli/tts/serve_vllm_omni.sh qwen3

# CosyVoice3 — voice cloning only, needs a reference voice (port 8092)
bash beatsdeck/cli/tts/serve_vllm_omni.sh cosyvoice3
```
(Run one at a time, or both if VRAM allows — lower `GPU_UTIL`, e.g. `GPU_UTIL=0.4`.)
List a server's voices: `curl http://127.0.0.1:8091/v1/audio/voices`.

## 3. Render the narrated talk (on Windows) — swap by flag
```bash
node beatsdeck/cli/render.mjs talks/autosci/index.html --tts qwen3-tts
node beatsdeck/cli/render.mjs talks/autosci/index.html --tts cosyvoice3
```
The adapter synthesizes one wav per beat (cached under `out/audio/`); the renderer places
each clip at its beat's offset and sizes the on-screen time to the narration.

## Voice config (env vars)
**qwen3-tts** (`--tts qwen3-tts`):
- `QWEN3_TTS_VOICE` (default `vivian`; e.g. `ryan`, `aiden`, `serena` — see `/v1/audio/voices`)
- `QWEN3_TTS_INSTRUCTIONS` (style, e.g. `"calm, measured narrator"`)
- `QWEN3_TTS_URL` (default `http://127.0.0.1:8091`), `QWEN3_TTS_LANG` (default `English`)

**cosyvoice3** (`--tts cosyvoice3`) — needs a reference voice:
- `COSYVOICE3_REF_AUDIO` (wav URL or `file://…`) **+** `COSYVOICE3_REF_TEXT` (its transcript), **or**
- `COSYVOICE3_VOICE` (an uploaded voice name — upload once via `POST /v1/audio/voices`)
- `COSYVOICE3_URL` (default `http://127.0.0.1:8092`)

## Reusing narration that already exists — `--tts prerendered`

A deck exported from **beatsdeck-chat** was narrated while it was being written, so
its clips and their exact durations are already on disk. `prerendered` reads them
instead of synthesizing anything, which needs no server, no GPU and no network —
and gives the mp4 the same voice the deck plays in the browser.

```bash
# the export folder is a talk directory: drop it in and render
cp -r ../beatsdeck-chat/decks/<slug>/export talks/<slug>
node cli/render.mjs talks/<slug>/index.html --tts prerendered
```

It reads `narration.json` beside `index.html`:

```json
{ "meta": { "voice": { "provider": "gemini", "voice": "Kore" } },
  "beats": [ { "beat": "enter-results",
               "text": "…what is said over this beat…",
               "clip": "audio/enter-results.8e486bfe.wav",
               "duration": 12.811 } ] }
```

`duration` is in seconds and is used as-is (probed with ffmpeg if absent), so the
on-screen time of a beat is the true length of its clip. Point it elsewhere with
`BEATSDECK_NARRATION=/path/to/narration.json`.

Two things it will tell you rather than paper over: a beat with no usable clip is
held silent at its estimated length and named in the summary, and a beat whose
`text` no longer matches the transcript is reported — that means the captions and
the voice would disagree, which nothing further down the pipeline can detect.

## Notes
- `--tts prerendered` needs no server either — it only reuses clips, it never makes them.
- RTX 50-series (Blackwell, sm_120) needs torch ≥ 2.8 + cu128 — handled by the install.
- WSL2 forwards `localhost`, so the Windows renderer reaches the WSL server at `127.0.0.1:<port>`.
- `--tts stub` (default) needs none of this — silent clips for layout/timing tests.
- Models: `Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice` (set `QWEN3_SIZE=1.7B` for the bigger one),
  `FunAudioLLM/Fun-CosyVoice3-0.5B-2512`.
