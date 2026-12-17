#!/bin/zsh
set -euo pipefail

ROOT="/Users/umedzuyouhei/note-publisher"
NODE_BIN="/Users/umedzuyouhei/.nvm/versions/node/v22.24.0/bin"
SECRET_FILE="/Users/umedzuyouhei/.config/note-publisher/manual-run-secret"
LOG_DIR="$ROOT/local-poster/data"
WORKER_URL="https://note-auto-publisher.yoheiumezu.workers.dev/admin/run"

export PATH="$NODE_BIN:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

mkdir -p "$LOG_DIR"

log() {
  printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG_DIR/daily-run.log"
}

if [[ ! -f "$SECRET_FILE" ]]; then
  log "ERROR manual run secret missing at $SECRET_FILE"
  exit 1
fi

SECRET="$(cat "$SECRET_FILE")"
status="$(curl -sS -o /tmp/note-auto-publisher-daily-run.out -w '%{http_code}' \
  -X POST "$WORKER_URL" -H "X-Run-Secret: $SECRET" || echo 000)"
log "POST /admin/run -> HTTP $status"

if [[ "$status" != "202" ]]; then
  log "ERROR unexpected status; body=$(cat /tmp/note-auto-publisher-daily-run.out 2>/dev/null || true)"
  exit 1
fi

# Wait for the Worker pipeline to deliver the article into the local queue.
DEADLINE=$(( $(date +%s) + 600 ))
while (( $(date +%s) < DEADLINE )); do
  if ls "$LOG_DIR"/articles/queue/*.json >/dev/null 2>&1; then
    log "article queued; running npm run post"
    cd "$ROOT"
    "$NODE_BIN/npm" run post >> "$LOG_DIR/post.log" 2>&1 && log "npm run post completed" || log "ERROR npm run post failed"
    exit 0
  fi
  sleep 10
done

log "ERROR timed out waiting for queued article"
exit 1
