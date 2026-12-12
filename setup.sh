#!/usr/bin/env bash
# Rebuild this install on another Linux PC with an NVIDIA GPU. Needs uv, curl and (for AI players) ollama.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p models/arcface models/flame data
uv venv --python 3.12 .venv; uv pip install -p .venv -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match
get() { [[ -s "$2" ]] || { curl -fL# -o "$2.part" "$1" && mv "$2.part" "$2"; }; }
get https://github.com/nlml/sheap/releases/download/v1.0.0/model_expressive.pt models/sheap_expressive.pt
get https://github.com/sb-ai-lab/EmotiEffLib/raw/main/models/affectnet_emotions/onnx/enet_b0_8_va_mtl.onnx models/enet_b0_8_va_mtl.onnx
[[ -s models/opengraphau_swin_s.pth ]] || .venv/bin/gdown 1GNjFKpd00nvgYIP2q7AzRSzfzEUfAqfT -O models/opengraphau_swin_s.pth
if [[ ! -e models/arcface/glintr100.onnx ]]; then get https://github.com/deepinsight/insightface/releases/download/v0.7/antelopev2.zip models/arcface/a.zip; python3 -I -c "
import zipfile,os
z=zipfile.ZipFile('models/arcface/a.zip')
for n in z.namelist():
    b=os.path.basename(n)
    if b in('scrfd_10g_bnkps.onnx','glintr100.onnx'): open('models/arcface/'+b,'wb').write(z.read(n))"; rm models/arcface/a.zip; fi
echo "Done. Run ./play"
