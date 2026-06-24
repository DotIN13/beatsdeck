/* BeatsDeck TTS adapter — CosyVoice3 via vLLM-Omni (/v1/audio/speech)
   CosyVoice3 is voice-cloning only (no presets): supply a reference voice.
     Server:  bash beatsdeck/cli/tts/serve_vllm_omni.sh cosyvoice3   (port 8092)
     Env (one of):
       COSYVOICE3_VOICE        an uploaded/precomputed voice name, OR
       COSYVOICE3_REF_AUDIO    reference wav (http(s) URL or file:// path) + COSYVOICE3_REF_TEXT
     Optional: COSYVOICE3_URL (default http://127.0.0.1:8092), COSYVOICE3_LANG (default "English") */
import { synthOpenAISpeech } from "./_omni_speech.mjs";

export default function cosyvoice3(segments, ctx = {}) {
  const url = process.env.COSYVOICE3_URL || "http://127.0.0.1:8092";
  const defaults = { language: process.env.COSYVOICE3_LANG || "English" };
  const voice = process.env.COSYVOICE3_VOICE;
  const refAudio = process.env.COSYVOICE3_REF_AUDIO;
  const refText = process.env.COSYVOICE3_REF_TEXT;
  if (voice) {
    defaults.voice = voice;
  } else if (refAudio && refText) {
    defaults.task_type = "Base";
    defaults.ref_audio = refAudio;
    defaults.ref_text = refText;
  } else {
    throw new Error(
      "cosyvoice3 needs a reference voice. Set either:\n" +
      "  COSYVOICE3_VOICE=<uploaded voice name>   (upload via POST /v1/audio/voices)\n" +
      "  or COSYVOICE3_REF_AUDIO=<wav url/file://> and COSYVOICE3_REF_TEXT=<its transcript>\n" +
      "See beatsdeck/cli/tts/README.md"
    );
  }
  return synthOpenAISpeech(segments, ctx, { url, label: "cosyvoice3", defaults });
}
