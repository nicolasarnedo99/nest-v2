#!/bin/bash
# Scores adapters on the three test sets with the phone's model (Q4_K_M), under results/retrain-v2/.
#
#   bash probe-retrain-eval.sh <label> <adapter.gguf|none> [<label> <adapter.gguf|none> ...]
#
# Each adapter is run on the fresh blind chat set (cases-chat-blind.json, 88), the old held-out chat set (48) and the 24 blind
# decisions. Only the summary lines are printed; every answer is saved in the result files.

cd "$(dirname "$0")" || exit 1
MODEL=QWEN3_5_2B_MULTIMODAL_Q4_K_M
while [ $# -ge 2 ]; do
  label=$1; adapter=$2; shift 2
  lora=(); [ "$adapter" != none ] && lora=(--lora="$adapter")
  node probe-chat-eval.mjs --file=cases-chat-blind.json --cases=blind --label="$label" --dir=retrain-v2 --model=$MODEL "${lora[@]}" 2>&1 | tail -1
  node probe-chat-eval.mjs --cases=heldout --label="$label" --dir=retrain-v2 --model=$MODEL "${lora[@]}" 2>&1 | tail -1
  node eval.mjs --cases=blind --label="$label" --dir=retrain-v2 --model=$MODEL "${lora[@]}" 2>&1 | tail -1
done
