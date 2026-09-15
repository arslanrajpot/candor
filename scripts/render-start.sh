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
DATA_PATHS=(cv.md config/profile.yml modes/_profile.md modes/_brief.md portals.yml writing-samples documents jds reports interview-prep batch/tracker-additions data workspaces)

# Multi-user mode keeps each account's data in workspaces/<id>. Two things in
# there are not data and stay out of candor-data: .home (the agent's own config,
# session logs and temp files) and the links to the app's modes/templates that
# lib/accounts/tenant.mjs recreates on demand.
rsync_opts_for() {
  if [ "$1" = "workspaces" ]; then
    echo "--no-links --exclude=.home/"
  fi
}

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
    # --depth 1: every boot on the free tier is a fresh container, and this
    # clone sits on the cold-start path. Only the tip is ever read, rebased on,
    # or pushed from, so the dashboard-edit/sweep history (which grows every
    # cycle) is dead weight here. Pull, rebase and push all work on a shallow
    # clone because the remote always holds the parent commits.
    if ! git clone --quiet --depth 1 --single-branch --branch main \
        "https://github.com/${DATA_REPO}.git" "$DATA_DIR"; then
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
      # shellcheck disable=SC2046
      rsync -a $(rsync_opts_for "$p") "$DATA_DIR/$p" "$REPO/$(dirname "$p")/"
    fi
  done
  lock_down_permissions
}

# A user's AI agent runs as its own unprivileged Linux user (lib/accounts/
# ai-runtime.mjs). Keep the owner's personal files, the accounts database and
# the synced copy of everything readable by root only, so such an agent cannot
# open them. Re-applied after every overlay because rsync copies the modes the
# files had in git. The app's own code stays world-readable.
lock_down_permissions() {
  chmod 700 "$(dirname "$DATA_DIR")" "$DATA_DIR" 2>/dev/null || true
  for p in "${DATA_PATHS[@]}"; do
    [ "$p" = "workspaces" ] && continue
    if [ -d "$REPO/$p" ]; then
      chmod -R go-rwx "$REPO/$p" 2>/dev/null || true
    elif [ -f "$REPO/$p" ]; then
      chmod 600 "$REPO/$p" 2>/dev/null || true
    fi
  done
  # Workspaces: passable but not listable; each workspace is 0700 and owned by its run user.
  [ -d "$REPO/workspaces" ] && chmod 711 "$REPO/workspaces" 2>/dev/null
  return 0
}

push_writes_back() {
  for p in "${DATA_PATHS[@]}"; do
    if [ -e "$REPO/$p" ]; then
      mkdir -p "$DATA_DIR/$(dirname "$p")"
      # shellcheck disable=SC2046
      rsync -a --delete $(rsync_opts_for "$p") "$REPO/$p" "$DATA_DIR/$(dirname "$p")/"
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

# The initial sync runs in the background, ahead of the loop, instead of
# blocking the server start. Render routes the first request (the one that woke
# the free instance) only once the port is open, so a foreground clone added its
# whole duration to every cold start — for the public /welcome page, which reads
# no personal data at all. Pages are force-dynamic and read files per request,
# so signed-in pages pick the data up as soon as the overlay lands (a few
# seconds after boot). The push-back loop still starts only AFTER this initial
# sync, exactly as before, so the empty pre-overlay checkout can never be
# pushed over candor-data.
(
  log "=== render-start: initial sync (background) ==="
  clone_or_pull_data
  overlay_onto_app
  log "=== render-start: initial sync done ==="
  while true; do
    sleep "$SYNC_INTERVAL"
    # Push first, then pull. The other order lost every dashboard edit: the
    # overlay rsyncs candor-data's older copy over the file the dashboard just
    # changed (rsync -a replaces any file whose size/mtime differ), so
    # push_writes_back then found nothing to commit. Reproduced locally against
    # a bare repo before this reorder; push_writes_back already rebases onto
    # whatever a sweep pushed meanwhile before it pushes.
    push_writes_back
    clone_or_pull_data && overlay_onto_app
  done
) &

# Everything the server writes from here on (an edited CV, a new report, the
# accounts database) is private to root by default; see lock_down_permissions.
umask 077
lock_down_permissions

log "=== render-start: starting dashboard on port ${PORT:-3300} ==="
cd "$REPO/web" || exit 1
exec node server.mjs start -p "${PORT:-3300}"
