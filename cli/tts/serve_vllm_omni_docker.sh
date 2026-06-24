#!/usr/bin/env bash
# ============================================================
# BeatsDeck — launch a vLLM-Omni TTS server via DOCKER (run in WSL)
#   bash serve_vllm_omni_docker.sh qwen3        # Qwen3-TTS CustomVoice, :8091
#   bash serve_vllm_omni_docker.sh cosyvoice3   # CosyVoice3 (cloning),  :8092
#
# Needs: Docker with NVIDIA GPU passthrough (docker run --gpus all works).
#   docker pull vllm/vllm-omni:v0.22.0   (done once)
# Env: PORT, NAME, GPU_UTIL (0.6), QWEN3_SIZE (0.6B|1.7B), VLLM_OMNI_IMAGE, HF_CACHE
# The container is detached (-d); Docker keeps it alive. Stop: docker rm -f <name>.
# ============================================================
set -euo pipefail

KEY="${1:-qwen3}"
IMAGE="${VLLM_OMNI_IMAGE:-vllm/vllm-omni:v0.22.0}"
GPU_UTIL="${GPU_UTIL:-0.6}"
HF_CACHE="${HF_CACHE:-$HOME/.cache/huggingface}"            # reuse already-downloaded models
DEPLOY_BASE="/usr/local/lib/python3.12/dist-packages/vllm_omni/deploy"

case "$KEY" in
  qwen3|qwen3-tts)
    SIZE="${QWEN3_SIZE:-0.6B}"
    MODEL="Qwen/Qwen3-TTS-12Hz-${SIZE}-CustomVoice"
    PORT="${PORT:-8091}"; NAME="${NAME:-beatsdeck-tts}"
    DEPLOY="$DEPLOY_BASE/qwen3_tts.yaml" ;;
  cosyvoice3|cosy)
    MODEL="FunAudioLLM/Fun-CosyVoice3-0.5B-2512"
    PORT="${PORT:-8092}"; NAME="${NAME:-beatsdeck-cosy}"
    DEPLOY="$DEPLOY_BASE/cosyvoice3.yaml" ;;
  *)
    echo "unknown model key: $KEY  (use: qwen3 | cosyvoice3)"; exit 1 ;;
esac

mkdir -p "$HF_CACHE"
docker rm -f "$NAME" 2>/dev/null || true
echo "+ docker run -d --name $NAME --gpus all $IMAGE  vllm serve $MODEL --omni :$PORT"
exec docker run -d --name "$NAME" --gpus all --ipc=host \
  -p "$PORT:$PORT" \
  -v "$HF_CACHE:/root/.cache/huggingface" \
  "$IMAGE" \
  vllm serve "$MODEL" --omni --host 0.0.0.0 --port "$PORT" \
  --trust-remote-code --enforce-eager --gpu-memory-utilization "$GPU_UTIL" \
  --deploy-config "$DEPLOY"
