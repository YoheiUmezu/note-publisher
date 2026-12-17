#!/bin/bash
set -euo pipefail
cd /workspace/local-poster
set -a
# shellcheck disable=SC1091
. /home/ubuntu/.note-daily.env
set +a
export HEADLESS=false
export NOTE_DRAFT_ONLY=true
exec xvfb-run -a -s "-screen 0 1440x900x24" /workspace/node_modules/.bin/tsx src/draft/daily.ts
