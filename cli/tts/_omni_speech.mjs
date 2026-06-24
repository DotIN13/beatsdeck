/* Shared client for vLLM-Omni's OpenAI-compatible /v1/audio/speech endpoint.
   Used by the qwen3-tts and cosyvoice3 adapters. Writes one cached wav per
   beat under <out>/audio/ and returns [{ beat, duration, clip }]. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { probeDuration } from "../compose.mjs";

export async function synthOpenAISpeech(segments, ctx, opts) {
  const base = (opts.url || "http://127.0.0.1:8091").replace(/\/$/, "");
  const label = opts.label || "vllm-omni";
  const defaults = opts.defaults || {};
  const audioDir = ctx.audioDir || path.join(process.cwd(), "audio");
  fs.mkdirSync(audioDir, { recursive: true });

  try {
    const r = await fetch(base + "/v1/audio/voices");
    const v = r.ok ? await r.json() : null;
    console.log("  " + label + ":", base, v && v.voices ? "| voices: " + v.voices.slice(0, 8).join(", ") : "");
  } catch (e) {
    throw new Error(
      label + " server unreachable at " + base + " (" + e.message + ").\n" +
      "  In WSL:  bash beatsdeck/cli/tts/setup_vllm_omni.sh   (once)\n" +
      "           bash beatsdeck/cli/tts/serve_vllm_omni.sh " + (label === "cosyvoice3" ? "cosyvoice3" : "qwen3") + "\n" +
      "  See beatsdeck/cli/tts/README.md"
    );
  }

  const out = [];
  let i = 0;
  for (const s of segments) {
    i++;
    const text = (s.text || "").trim();
    if (!text) { out.push({ beat: s.beat, duration: 1.0, clip: null }); continue; }
    const key = crypto.createHash("sha1").update(text + "|" + label + "|" + JSON.stringify(defaults)).digest("hex").slice(0, 8);
    const clip = path.join(audioDir, String(i).padStart(2, "0") + "-" + s.beat + "." + key + ".wav");
    if (!fs.existsSync(clip) || fs.statSync(clip).size < 200) {
      const body = Object.assign({ input: text, response_format: "wav" }, defaults);
      const res = await fetch(base + "/v1/audio/speech", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(label + " tts failed (" + s.beat + "): " + res.status + " " + (await res.text()).slice(0, 280));
      fs.writeFileSync(clip, Buffer.from(await res.arrayBuffer()));
    }
    const duration = (await probeDuration(clip)) || 2.0;
    out.push({ beat: s.beat, duration, clip });
    process.stdout.write("\r  synth " + i + "/" + segments.length + "  (" + s.beat + ")            ");
  }
  process.stdout.write("\n");
  return out;
}
