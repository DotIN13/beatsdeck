/* BeatsDeck TTS adapter — STUB (offline)
   Estimates a narration duration from word count and emits no audio clip
   (the renderer fills the audio track with silence). Swap in a real
   provider by adding cli/tts/<name>.mjs that default-exports the same shape:
     async (segments) => [{ beat, duration, clip? }]
   where segments = [{ beat, text }]. */

export function estimateDuration(text) {
  var words = (text || "").trim().split(/\s+/).filter(Boolean).length;
  var sec = words / 2.6;            // ~156 words/min
  return Math.min(22, Math.max(1.6, sec + 0.5));
}

export default async function stubTTS(segments) {
  return segments.map(function (s) {
    return { beat: s.beat, duration: estimateDuration(s.text), clip: null };
  });
}
