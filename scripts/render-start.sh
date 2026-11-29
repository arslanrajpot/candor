#!/bin/bash
# render-start.sh — Render.com container entrypoint for the career-ops web
# dashboard (Dockerfile.render's ENTRYPOINT). Mirrors
# .github/workflows/sweeps.yml's public-code / private-data split: this repo
# (candor) is public, so personal data is not committed here — a private
# companion repo (candor-data) holds it at the same relative paths, exactly
# as the GitHub Actions workflow and scripts/sync-from-candor-data.sh already
# do it. This script is the third place that pattern lives, now for a
# long-running host instead of a one-shot job or a local poll.
#
# Render's free-tier web services have an EPHEMERAL filesystem — confirmed in
# Render's own docs: a free service cannot attach a persistent disk, and any
# local write is lost on restart, redeploy, or the routine 15-minute-idle
# sleep/wake cycle. candor-data (a durable git repo) is therefore this app's
# only real persistence layer, not an optional nicety:
#   - at boot, and again every CANDOR_DATA_SYNC_INTERVAL seconds, this script
#     pulls candor-data and re-overlays it onto the running checkout, so a
#     long-lived warm instance also picks up whatever the scheduled GitHub
#     Actions sweeps wrote in the meantime;
#   - the same loop copies the overlay paths back out of the checkout and
#     pushes them to candor-data, so anything edited THROUGH the dashboard
#     (a status change, a personalization edit, a new report) survives the
#     next sleep/restart instead of evaporating with the container.
#
# See docs/HOSTING.md for the one-time Render setup (secrets, the Claude
# subscription token, the private-repo PAT) this depends on.

set -uo pipefail

REPO="/app"
DATA_DIR="/data/candor-data-live"
DATA_REPO="${CANDOR_DATA_REPO:-arslanrajpot/candor-data}"
SYNC_INTERVAL="${CANDOR_DATA_SYNC_INTERVAL:-120}"
LOG_FILE="$REPO/data/logs/render-start.log"
mkdir -p "$(dirname "$LOG_FILE")"

# The same curated path list .github/workflows/sweeps.yml and
# scripts/sync-from-candor-data.sh already use, kept identical on purpose —
# a human (or an agent) reading one of the three should be able to trust the
# other two without re-deriving the list.
DATA_PATHS=(cv.md config/profile.yml modes/_profile.md modes/_brief.md portals.yml writing-samples documents jds reports interview-prep batch/tracker-additions data)

log() { echo "$(date -u '+%Y-%m-%d %H:%M:%S') $*" | tee -a "$LOG_FILE"; }

if [ -z "${CANDOR_DATA_PAT:-}" ]; then
  log "FATAL: CANDOR_DATA_PAT is not set — see docs/HOSTING.md"
  exit 1
fi

# A credential helper, not a token embedded in the remote URL: git sometimes
# echoes the remote URL in its own error output, and a literal token in that
# string would then sit in Render's log viewer. The helper keeps the token out
# of every string git might print.
git config --global credential.helper \
  '!f() { echo "username=x-access-token"; echo "password=$CANDOR_DATA_PAT"; }; f'
git config --global user.name "career-ops-render"
git config --global user.email "github-actions[bot]@users.noreply.github.com"
git config --global --add safe.directory "$DATA_DIR"

clone_or_pull_data() {
  if [ ! -d "$DATA_DIR/.git" ]; then
    log "cloning candor-data (first boot this container)"
    rm -rf "$DATA_DIR"
    if ! git clone --quiet "https://github.com/${DATA_REPO}.git" "$DATA_DIR"; then
      log "clone failed — dashboard will start with no personal data until the next cycle"
      return 1
    fi
  else
    log "pulling candor-data"
    if ! git -C "$DATA_DIR" pull --quiet --rebase origin main; then
      log "pull failed — continuing with whatever is already on disk"
      git -C "$DATA_DIR" rebase --abort >/dev/null 2>&1 || true
      return 1
    fi
  fi
  return 0
}

overlay_onto_app() {
  for p in "${DATA_PATHS[@]}"; do
    if [ -e "$DATA_DIR/$p" ]; then
      mkdir -p "$REPO/$(dirname "$p")"
      rsync -a "$DATA_DIR/$p" "$REPO/$(dirname "$p")/"
    fi
  done
}

push_writes_back() {
  for p in "${DATA_PATHS[@]}"; do
    if [ -e "$REPO/$p" ]; then
      mkdir -p "$DATA_DIR/$(dirname "$p")"
      rsync -a --delete "$REPO/$p" "$DATA_DIR/$(dirname "$p")/"
    fi
  done
  (
    cd "$DATA_DIR" || exit 0
    git add -A
    if git diff --cached --quiet; then
      return 0
    fi
    if ! git commit -m "Dashboard edit $(date -u +%Y-%m-%dT%H:%M:%SZ)" --quiet; then
      log "push-back: commit failed"
      return 0
    fi
    if ! git pull --quiet --rebase origin main; then
      log "push-back: rebase conflict against a concurrent writer (likely a GitHub Actions sweep) — will retry next cycle"
      git rebase --abort >/dev/null 2>&1 || true
      return 0
    fi
    if git push --quiet origin main; then
      log "push-back: pushed dashboard edits to candor-data"
    else
      log "push-back: push failed — will retry next cycle"
    fi
  )
}

log "=== render-start: initial sync ==="
clone_or_pull_data
overlay_onto_app

(
  while true; do
    sleep "$SYNC_INTERVAL"
    clone_or_pull_data && overlay_onto_app
    push_writes_back
  done
) &

log "=== render-start: starting dashboard on port ${PORT:-3300} ==="
cd "$REPO/web" || exit 1
exec node server.mjs start -p "${PORT:-3300}"
