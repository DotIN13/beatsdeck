/* BeatsDeck TTS adapter — PRERENDERED (offline, no server)
   Reuses narration audio that already exists instead of synthesizing anything:
   a `narration.json` manifest next to the talk, listing one clip per beat.

     node cli/render.mjs talks/<slug>/index.html --tts prerendered

   This is what a deck exported from beatsdeck-chat carries — it narrated every
   beat while it was being built, so the clips and their exact durations are
   already on disk and re-speaking them would only cost time and change the
   voice. Point the renderer at them and the mp4 gets the same audio the deck
   plays in the browser.

   Manifest shape (either the object form or a bare array):

     { "meta": { … },
       "beats": [ { "beat": "enter-results",
                    "text":  "…what is said over this beat…",
                    "clip":  "audio/enter-results.8e486bfe.wav",   // relative to the manifest
                    "duration": 12.811 } ] }                        // seconds; probed if absent

   Where it looks, in order: $BEATSDECK_NARRATION (a file or a directory), the
   talk directory (two up from <out>/audio), <out>/, <out>/audio/, and the
   current directory.

   A beat with no usable clip is not fatal: it is held silent for the length its
   words would have taken, and named in the summary, so a partly-narrated deck
   still renders. */
import fs from "node:fs";
import path from "node:path";
import { probeDuration } from "../compose.mjs";
import { estimateDuration } from "./stub.mjs";

const MANIFEST = "narration.json";

function candidates(ctx) {
  const list = [];
  const asked = process.env.BEATSDECK_NARRATION;
  if (asked) list.push(asked.toLowerCase().endsWith(".json") ? asked : path.join(asked, MANIFEST));
  const audioDir = ctx && ctx.audioDir;
  if (audioDir) {
    list.push(path.join(audioDir, "..", "..", MANIFEST)); // the talk dir (out/audio -> out -> talk)
    list.push(path.join(audioDir, "..", MANIFEST));       // --out pointed straight at the talk dir
    list.push(path.join(audioDir, MANIFEST));
  }
  list.push(path.join(process.cwd(), MANIFEST));
  return list.map(function (p) { return path.resolve(p); });
}

function norm(text) {
  return String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
}

export default async function prerenderedTTS(segments, ctx) {
  const tried = candidates(ctx || {});
  const file = tried.find(function (f) { return fs.existsSync(f); });
  if (!file) {
    throw new Error(
      "no " + MANIFEST + " found — this adapter reuses clips, it does not make them.\n" +
      "  Looked in:\n    " + tried.join("\n    ") + "\n" +
      "  Export a deck from beatsdeck-chat (it writes narration.json + audio/ beside\n" +
      "  index.html), or set BEATSDECK_NARRATION to the manifest. For silent timing\n" +
      "  tests use --tts stub."
    );
  }

  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  const entries = Array.isArray(manifest) ? manifest : manifest.beats || [];
  const root = path.dirname(file);
  const byBeat = new Map(entries.map(function (e) { return [e.beat, e]; }));
  const voice = manifest.meta && manifest.meta.voice;
  console.log(
    "  prerendered:", path.relative(process.cwd(), file),
    "|", entries.length, "beat(s)",
    voice ? "| voice: " + (voice.provider || "?") + "/" + (voice.voice || "?") : ""
  );

  const out = [];
  const missing = [];
  const stale = [];

  for (const s of segments) {
    const entry = byBeat.get(s.beat);
    const clip = entry && entry.clip ? path.resolve(root, entry.clip) : null;
    const usable = clip && fs.existsSync(clip) && fs.statSync(clip).size > 200;

    if (!usable) {
      missing.push(s.beat);
      out.push({ beat: s.beat, duration: estimateDuration(s.text), clip: null });
      continue;
    }

    // The clip is of whatever the manifest says was said. If the transcript has
    // been edited since, the captions and the voice no longer agree — worth
    // saying out loud, because nothing downstream can detect it.
    if (entry.text && norm(entry.text) !== norm(s.text)) stale.push(s.beat);

    let duration = Number(entry.duration);
    if (!(duration > 0)) duration = (await probeDuration(clip)) || estimateDuration(s.text);
    out.push({ beat: s.beat, duration: duration, clip: clip });
  }

  const spoken = out.filter(function (o) { return o.clip; });
  const total = out.reduce(function (t, o) { return t + o.duration; }, 0);
  console.log(
    "  prerendered:", spoken.length + "/" + segments.length, "clip(s) reused ·",
    total.toFixed(1) + "s of timeline"
  );
  if (missing.length) {
    console.warn(
      "  ! no clip for " + missing.length + " beat(s): " + missing.join(", ") +
      "\n    held silent at their estimated length — re-narrate them in beatsdeck-chat" +
      "\n    and export again for a fully spoken render."
    );
  }
  if (stale.length) {
    console.warn(
      "  ! the transcript no longer matches the recorded narration for: " + stale.join(", ") +
      "\n    the captions will say one thing and the voice another."
    );
  }
  return out;
}
