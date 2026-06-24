/* BeatsDeck TTS adapter — Qwen3-TTS via vLLM-Omni (/v1/audio/speech)
   Preset English voices (no reference clip needed).
     Server:  bash beatsdeck/cli/tts/serve_vllm_omni.sh qwen3   (port 8091)
     Env:     QWEN3_TTS_URL (default http://127.0.0.1:8091)
              QWEN3_TTS_VOICE (default "vivian"; see GET /v1/audio/voices)
              QWEN3_TTS_LANG (default "English")
              QWEN3_TTS_INSTRUCTIONS (optional style, e.g. "calm, measured narrator") */
import { synthOpenAISpeech } from "./_omni_speech.mjs";

export default function qwen3tts(segments, ctx = {}) {
  const url = process.env.QWEN3_TTS_URL || process.env.VLLM_OMNI_URL || "http://127.0.0.1:8091";
  const defaults = {
    voice: process.env.QWEN3_TTS_VOICE || "vivian",
    language: process.env.QWEN3_TTS_LANG || "English",
  };
  if (process.env.QWEN3_TTS_INSTRUCTIONS) defaults.instructions = process.env.QWEN3_TTS_INSTRUCTIONS;
  return synthOpenAISpeech(segments, ctx, { url, label: "qwen3-tts", defaults });
}
