#!/usr/bin/env bash
set -euo pipefail
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
base="${NEON_SEMANTIC_MODEL:-$HOME/.gemini/config/neon-engineering-model/e5-small-761b726}"
command -v python3 >/dev/null || { echo 'Python 3 with venv is required.' >&2; exit 1; }
command -v curl >/dev/null || { echo 'curl is required.' >&2; exit 1; }
command -v sha256sum >/dev/null || exit 1
check() { (cd "$1" && sha256sum -c --status <<'SHA'
0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39  tokenizer.json
f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193  onnx/model_quantized.onnx
SHA
); }
probe() { local python="$1/venv/bin/python"; printf '"verify real application"\n' | TOKENIZERS_PARALLELISM=false "$python" "$src/scripts/semantic.py" "$1" | "$python" -c 'import json,sys,math;x=json.load(sys.stdin);assert len(x)==384 and abs(sum(v*v for v in x)-1)<.02'; }
if [[ -d "$base" ]]; then
  if check "$base" && probe "$base"; then echo 'Existing semantic model verified.'; exit 0; fi
  echo "Existing model failed validation; leave it untouched and choose a new NEON_SEMANTIC_MODEL directory." >&2; exit 1
fi
# ONNX Runtime 1.23.2 has no Python 3.14 wheel. Keep system Python
# untouched; choose a compatible already-installed interpreter before download.
venv_python="${NEON_SEMANTIC_PYTHON:-python3}"
compatible_python() { "$1" -c 'import sys; assert (3,10) <= sys.version_info[:2] <= (3,13)' >/dev/null 2>&1; }
if ! compatible_python "$venv_python"; then
  if [[ -z "${NEON_SEMANTIC_PYTHON:-}" ]]; then
    for candidate in python3.13 python3.12 python3.11 python3.10; do
      if command -v "$candidate" >/dev/null && compatible_python "$candidate"; then venv_python="$candidate"; break; fi
    done
    if ! compatible_python "$venv_python" && command -v uv >/dev/null; then
      candidate="$(uv python find 3.13 2>/dev/null || true)"
      if [[ -n "$candidate" ]] && compatible_python "$candidate"; then venv_python="$candidate"; fi
    fi
  fi
  compatible_python "$venv_python" || { echo 'Semantic model requires Python 3.10–3.13 for pinned ONNX. Install Python 3.13 locally (e.g. uv python install 3.13), or set NEON_SEMANTIC_PYTHON to a compatible interpreter.' >&2; exit 1; }
fi
mkdir -p "$(dirname "$base")"
stage="$(mktemp -d "$(dirname "$base")/.e5-stage.XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/onnx"
pin=761b726dd34fb83930e26aab4e9ac3899aa1fa78
for f in tokenizer.json onnx/model_quantized.onnx; do curl --fail --location --retry 2 --max-time 240 "https://huggingface.co/Xenova/multilingual-e5-small/resolve/$pin/$f" -o "$stage/$f"; done
check "$stage"
# Venv scripts contain absolute paths, so install only after moving to final path.
mv -- "$stage" "$base"
if ! "$venv_python" -m venv "$base/venv" || ! "$base/venv/bin/python" -m pip install --disable-pip-version-check --no-cache-dir 'onnxruntime==1.23.2' 'tokenizers==0.22.1' || ! probe "$base"; then
  echo "Semantic setup failed at $base. Existing plugin untouched; choose a fresh NEON_SEMANTIC_MODEL directory for retry." >&2; exit 1
fi
echo 'Offline semantic model verified. No model API, no API key.'
