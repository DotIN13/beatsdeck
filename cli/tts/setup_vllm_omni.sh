#!/usr/bin/env bash
# ============================================================
# BeatsDeck — vLLM-Omni setup (run inside WSL Ubuntu, on the GPU)
#
#   bash beatsdeck/cli/tts/setup_vllm_omni.sh
#
# Installs vLLM-Omni (newest vLLM base + torch cu128, Blackwell/RTX 50xx ready),
# which serves TTS models (Qwen3-TTS, CosyVoice3, ...) behind an OpenAI-compatible
# /v1/audio/speech API. Models download on first `vllm serve`. Idempotent.
# ============================================================
set -euo pipefail

OMNI_DIR="${VLLM_OMNI_DIR:-$HOME/vllm-omni-env}"
VENV="$OMNI_DIR/.venv"

echo "== 1/3  venv: $VENV =="
mkdir -p "$OMNI_DIR"
[ -d "$VENV" ] || python3 -m venv "$VENV"
# shellcheck disable=SC1091
source "$VENV/bin/activate"
python -m pip install -U pip wheel setuptools

echo "== 2/3  install vLLM 0.22 + vLLM-Omni 0.22 (matched; torch cu128 for Blackwell) =="
# vLLM is the base engine + `vllm` CLI; vLLM-Omni adds the --omni TTS serving.
# Install vllm FIRST so it pins a Blackwell-compatible torch (vllm-omni's metadata omits vllm).
pip install "vllm==0.22.0"
pip install "vllm-omni==0.22.0"
pip install soundfile huggingface_hub

echo "== 3/3  sanity =="
python - <<'PY'
import torch
print("torch", torch.__version__, "cuda", torch.version.cuda, "avail", torch.cuda.is_available())
if torch.cuda.is_available():
    print("device", torch.cuda.get_device_name(0), "capability", torch.cuda.get_device_capability(0))
import vllm; print("vllm", vllm.__version__)
try:
    import vllm_omni
    print("vllm_omni", getattr(vllm_omni, "__version__", "?"))
except Exception as e:
    print("vllm_omni import error:", e)
PY

echo
echo "DONE. Start a TTS server (models auto-download on first run):"
echo "  bash $(cd "$(dirname "$0")" && pwd)/serve_vllm_omni.sh qwen3        # port 8091, preset voices"
echo "  bash $(cd "$(dirname "$0")" && pwd)/serve_vllm_omni.sh cosyvoice3   # port 8092, voice cloning"
echo "Then on Windows:"
echo "  node beatsdeck/cli/render.mjs talks/autosci/index.html --tts qwen3-tts"
