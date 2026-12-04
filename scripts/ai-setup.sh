#!/bin/sh
# Download the local AI models into the Ollama container on Buddy's. Run once (and again to change models):
#   sh ~/smart-pos/scripts/ai-setup.sh
# Sizes: the small model (SLM) is about 1 GB, the larger model (LLM) about 4.7 GB.
# Buddy's needs about 8 GB of free memory for the larger model; with less, use a smaller one:
#   LOCAL_LLM=qwen2.5:3b sh scripts/ai-setup.sh     (and put LOCAL_LLM=qwen2.5:3b in .env)
set -e
cd "$(dirname "$0")/.."
[ -f .env ] && . ./.env
SLM="${LOCAL_SLM:-qwen2.5:1.5b}"
LLM="${LOCAL_LLM:-qwen2.5:7b}"
echo "Memory on this computer:"; free -h 2>/dev/null | sed -n '1,2p' || true
docker compose up -d ollama
echo "Downloading the small model $SLM ..."
docker compose exec -T ollama ollama pull "$SLM"
echo "Downloading the larger model $LLM ..."
docker compose exec -T ollama ollama pull "$LLM" || echo "Could not download $LLM. The small model still works; try a smaller LLM (see the top of this file)."
docker compose up -d sync
echo
echo "Models on Buddy's:"
docker compose exec -T ollama ollama list
echo "Done. Open Ask on a tablet and type a question."
