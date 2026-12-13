#!/usr/bin/env bash
# Bengali captions. Whisper alone is poor at Bengali, so this adds the Bengali.AI competition model (Apache 2.0, about 1.5 GB).
set -euo pipefail; cd "$(dirname "$0")/.."
[[ -f models/whisper-bn/model.bin ]] && { echo "Already installed."; exit 0; }
OUT="$PWD/models/whisper-bn"; cd "$(mktemp -d)"      # away from the game's own packages
uv run --no-project --python 3.12 --with 'transformers<5' --with ctranslate2 --with sentencepiece --with torch==2.8.0 --index https://download.pytorch.org/whl/cpu \
  ct2-transformers-converter --model bengaliAI/tugstugi_bengaliai-asr_whisper-medium --output_dir "$OUT" --quantization float16 --copy_files tokenizer.json tokenizer_config.json preprocessor_config.json
echo "Done. Restart the game."
