#!/usr/bin/env bash
# ============================================================
# BeatsDeck — launch a vLLM-Omni TTS server (run in WSL)
#   bash serve_vllm_omni.sh qwen3        # Qwen3-TTS CustomVoice, port 8091
#   bash serve_vllm_omni.sh cosyvoice3   # CosyVoice3 (cloning),   port 8092
# Env: PORT, GPU_UTIL (default 0.6), QWEN3_SIZE (0.6B|1.7B, default 0.6B)
# ============================================================
set -euo pipefail

OMNI_DIR="${VLLM_OMNI_DIR:-$HOME/vllm-omni-env}"
# shellcheck disable=SC1091
source "$OMNI_DIR/.venv/bin/activate"

KEY="${1:-qwen3}"
GPU_UTIL="${GPU_UTIL:-0.6}"
PKG="$(python -c 'import vllm_omni,os;print(os.path.dirname(vllm_omni.__file__))' 2>/dev/null || true)"

case "$KEY" in
  qwen3|qwen3-tts)
    SIZE="${QWEN3_SIZE:-0.6B}"
    MODEL="Qwen/Qwen3-TTS-12Hz-${SIZE}-CustomVoice"
    PORT="${PORT:-8091}"
    ARGS=(serve "$MODEL" --omni --host 0.0.0.0 --port "$PORT" --trust-remote-code --enforce-eager --gpu-memory-utilization "$GPU_UTIL")
    YAML="$PKG/deploy/qwen3_tts.yaml"
    [ -n "$PKG" ] && [ -f "$YAML" ] && ARGS+=(--deploy-config "$YAML")
    ;;
  cosyvoice3|cosy)
    MODEL="FunAudioLLM/Fun-CosyVoice3-0.5B-2512"
    PORT="${PORT:-8092}"
    ARGS=(serve "$MODEL" --omni --host 0.0.0.0 --port "$PORT" --trust-remote-code --enforce-eager --gpu-memory-utilization "$GPU_UTIL")
    ;;
  *)
    echo "unknown model key: $KEY  (use: qwen3 | cosyvoice3)"; exit 1 ;;
esac

echo "+ vllm ${ARGS[*]}"
exec vllm "${ARGS[@]}"
