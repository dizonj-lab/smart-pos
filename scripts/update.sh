#!/bin/sh
# Update Buddy's to the latest code and rebuild. Run from anywhere: sh ~/smart-pos/scripts/update.sh
# Open tablets notice the new version within a minute and offer "Update now"
# (on the sign-in screen they update by themselves).
set -e
cd "$(dirname "$0")/.."
git pull --ff-only
export GIT_SHA="$(git rev-parse --short HEAD)"
docker compose up -d --build
echo
echo "Now serving:"
sleep 2
curl -s "http://localhost:${SMART_POS_PORT:-8092}/version.json" || echo "(could not read version.json yet; check: docker compose ps)"
echo
