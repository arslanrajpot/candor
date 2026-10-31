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
#     next sleep/restart instead of evaporating with the container;
#   - on shutdown (deploy, restart, the idle sleep) it pushes one last time.
#
# SQLite databases (the accounts database, RoleScore's) are NOT copied as
# files. Copying a database file over the live one swaps it out from under the
# server's open connection: every later sign-up, password reset or admin change
# goes to a deleted file and is gone at the next restart. Instead they are
# restored once at boot, before the server starts, and pushed as consistent
# snapshots (scripts/sqlite-snapshot.mjs).
#
# See docs/HOSTING.md for the one-time Render setup (secrets, the Claude
# subscription token, the private-repo PAT) this depends on.

set -uo pipefail
# Everything this script and the server write (an edited CV, a new report, the
# accounts database) is private to root by default; see lock_down_permissions.
umask 077

REPO="${CANDOR_APP_DIR:-/app}"
DATA_DIR="${CANDOR_SYNC_DATA_DIR:-/data/candor-data-live}"
STATE_DIR="${CANDOR_SYNC_STATE_DIR:-/data/state}"
DATA_REPO="${CANDOR_DATA_REPO:-arslanrajpot/candor-data}"
SYNC_INTERVAL="${CANDOR_DATA_SYNC_INTERVAL:-120}"
# Outside every synced path: a log inside data/ changed on every cycle and so
# forced a commit to candor-data every two minutes.
LOG_FILE="$STATE_DIR/render-start.log"
SYNC_STATUS="$STATE_DIR/sync-status.json"
SYNC_LOCK="$STATE_DIR/sync.lock"
LAST_OVERLAID="$STATE_DIR/last-overlaid"
INITIAL_DONE="$STATE_DIR/initial-sync-done"
STOPPING="$STATE_DIR/stopping"
mkdir -p "$STATE_DIR/restored"
chmod 700 "$STATE_DIR"
rm -f "$STOPPING" "$INITIAL_DONE"
rmdir "$SYNC_LOCK" 2>/dev/null || true
# The server reads sync-status.json and initial-sync-done from here (/api/ready).
export CANDOR_SYNC_STATE_DIR="$STATE_DIR"

# The same curated path list .github/workflows/sweeps.yml and
# scripts/sync-from-candor-data.sh already use, kept identical on purpose —
# a human (or an agent) reading one of the three should be able to trust the
# other two without re-deriving the list.
DATA_PATHS=(cv.md config/profile.yml modes/_profile.md modes/_brief.md portals.yml writing-samples documents jds reports interview-prep batch/tracker-additions batch/batch-input.tsv batch/batch-state.tsv data output workspaces)

# Databases restored at boot and pushed as snapshots, never rsynced.
SQLITE_FILES=(data/candor-accounts.db data/rolescore.db)

# What never moves between the checkout and candor-data, in either direction:
#   workspaces: .home (each run's agent config, session logs, temp files) and the
#     links to the app's modes/templates that lib/accounts/tenant.mjs recreates;
#   data: logs, lock directories, temp files, SQLite side files, and the
#     databases themselves (see SQLITE_FILES).
rsync_opts_for() {
  case "$1" in
    workspaces) echo "--no-links --exclude=.home/" ;;
    data) echo "--exclude=/data/logs/ --exclude=*.lock --exclude=*.lock/ --exclude=*.runner/ --exclude=*.tmp --exclude=*-wal --exclude=*-shm --exclude=*-journal --exclude=/data/candor-accounts.db --exclude=/data/rolescore.db" ;;
  esac
}

# The same set as a path test, for the files overlay_onto_app copies or deletes:
# a file the sync never copies is never deleted by it either (deleting a live
# -wal file would lose whatever the database hadn't checkpointed yet).
is_unsynced_path() {
  case "$1" in
    data/logs/*|data/candor-accounts.db*|data/rolescore.db*) return 0 ;;
    *-wal|*-shm|*-journal|*.tmp|*.lock|*.lock/*|*.runner/*) return 0 ;;
    workspaces/*/.home/*) return 0 ;;
  esac
  return 1
}

log() { echo "$(date -u '+%Y-%m-%d %H:%M:%S') $*" | tee -a "$LOG_FILE"; }

# A small JSON file the readiness check reads: the current state, when the
# last sync succeeded, and the last problem (kept after later successes, so a
# conflict that was rescued stays visible). Never holds secrets.
status_field() { [ -f "$SYNC_STATUS" ] && sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" "$SYNC_STATUS"; }
set_status() {
  local state="$1" message="${2:-}"
  local now last_ok last_error last_error_at
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  last_ok=$(status_field lastOkAt)
  last_error=$(status_field lastError)
  last_error_at=$(status_field lastErrorAt)
  if [ "$state" = "ok" ]; then
    last_ok="$now"
  else
    last_error=${message//\"/\'}
    last_error_at="$now"
  fi
  printf '{"state":"%s","at":"%s","lastOkAt":"%s","lastError":"%s","lastErrorAt":"%s"}\n' \
    "$state" "$now" "$last_ok" "$last_error" "$last_error_at" > "$SYNC_STATUS.tmp" &&
    mv -f "$SYNC_STATUS.tmp" "$SYNC_STATUS"
}

if [ -z "${CANDOR_DATA_PAT:-}" ]; then
  log "FATAL: CANDOR_DATA_PAT is not set — see docs/HOSTING.md"
  exit 1
fi

# A credential helper, not a token embedded in the remote URL: git sometimes
# echoes the remote URL in its own error output, and a literal token in that
# string would then sit in Render's log viewer. The helper keeps the token out
# of every string git might print.
if [ -z "${CANDOR_SYNC_SKIP_GIT_CONFIG:-}" ]; then
  git config --global credential.helper \
    '!f() { echo "username=x-access-token"; echo "password=$CANDOR_DATA_PAT"; }; f'
  git config --global user.name "career-ops-render"
  git config --global user.email "github-actions[bot]@users.noreply.github.com"
  git config --global --add safe.directory "$DATA_DIR"
fi
DATA_REMOTE="${CANDOR_DATA_REMOTE_URL:-https://github.com/${DATA_REPO}.git}"

# --- Databases: restore once, before the server opens them ---------------------

# Fetch one file of candor-data through GitHub's API (a few hundred KB, about a
# second, instead of waiting for the whole clone). The token goes to curl on
# stdin, so it never appears in a process list another account's agent could
# read. Prints the HTTP status; the body goes to $2.
fetch_data_file() {
  local path="$1" out="$2"
  if [ -n "${CANDOR_SYNC_FETCH_CMD:-}" ]; then "$CANDOR_SYNC_FETCH_CMD" "$path" "$out"; return; fi
  printf 'header = "Authorization: Bearer %s"\n' "$CANDOR_DATA_PAT" |
    curl -sS -K - --max-time 30 -o "$out" -w '%{http_code}' \
      -H "Accept: application/vnd.github.raw" \
      "https://api.github.com/repos/${DATA_REPO}/contents/${path}?ref=main" 2>/dev/null
}

# A database is pushed only after it was restored (or found not to exist yet),
# so an instance that couldn't read the saved copy never overwrites it.
restore_databases() {
  local db status attempt mark tmp
  for db in "${SQLITE_FILES[@]}"; do
    mark="$STATE_DIR/restored/$(basename "$db")"
    if [ -e "$REPO/$db" ]; then
      touch "$mark"
      continue
    fi
    mkdir -p "$(dirname "$REPO/$db")"
    tmp="$REPO/$db.restore.tmp"
    status=""
    for attempt in 1 2 3; do
      status=$(fetch_data_file "$db" "$tmp")
      if [ "$status" = "200" ] || [ "$status" = "404" ]; then break; fi
      sleep 2
    done
    if [ "$status" = "200" ]; then
      # A database saved while in WAL mode keeps recent writes in its -wal
      # file; SQLite replays it on first open.
      if [ "$(fetch_data_file "$db-wal" "$tmp-wal")" = "200" ]; then mv -f "$tmp-wal" "$REPO/$db-wal"; fi
      rm -f "$tmp-wal"
      mv -f "$tmp" "$REPO/$db"
      chmod 600 "$REPO/$db" 2>/dev/null
      touch "$mark"
      log "restored $db"
    elif [ "$status" = "404" ]; then
      rm -f "$tmp"
      touch "$mark"
      log "$db not saved yet — starting a new one"
    else
      rm -f "$tmp"
      log "WARNING: could not restore $db (HTTP ${status:-none}); it will not be pushed until a restart restores it"
      set_status error "could not restore $db at boot"
    fi
  done
}

snapshot_databases() {
  local db out
  for db in "${SQLITE_FILES[@]}"; do
    [ -f "$STATE_DIR/restored/$(basename "$db")" ] || continue
    [ -f "$REPO/$db" ] || continue
    if ! out=$(node "$REPO/scripts/sqlite-snapshot.mjs" "$REPO/$db" "$DATA_DIR/$db" 2>&1); then
      log "snapshot of $db failed: $out"
      continue
    fi
    # Side files committed by the old file-copy sync are stale once a snapshot
    # (which includes their contents) is in place.
    git -C "$DATA_DIR" rm -q --ignore-unmatch -- "$db-wal" "$db-shm" "$db-journal" >/dev/null 2>&1 || true
  done
}

# --- candor-data sync ------------------------------------------------------------

# Rebase this server's commits onto candor-data. A conflict (usually a sweep and
# a dashboard edit touching the same lines of the tracker or pipeline) is retried
# keeping this server's version of just the conflicting lines (during a rebase
# "theirs" is the local commit being replayed); everything else from both sides
# is kept. If even that fails, the local commits are saved to a rescue branch
# and this copy resets to candor-data, so syncing never stops and nothing is lost.
rebase_onto_remote() {
  if git -C "$DATA_DIR" pull --quiet --rebase origin main >/dev/null 2>&1; then return 0; fi
  git -C "$DATA_DIR" rebase --abort >/dev/null 2>&1 || true
  log "sync: conflict with a concurrent writer — retrying, keeping this server's edit on the conflicting lines"
  if git -C "$DATA_DIR" pull --quiet --rebase -X theirs origin main >/dev/null 2>&1; then return 0; fi
  git -C "$DATA_DIR" rebase --abort >/dev/null 2>&1 || true
  local branch
  branch="rescue/render-$(date -u +%Y%m%dT%H%M%SZ)"
  if ! git -C "$DATA_DIR" push --quiet origin "HEAD:refs/heads/$branch" 2>/dev/null; then
    log "sync: unresolvable conflict and the rescue branch could not be pushed — keeping local commits, will retry"
    set_status error "sync conflict; retrying"
    return 1
  fi
  git -C "$DATA_DIR" fetch --quiet origin main && git -C "$DATA_DIR" reset --quiet --hard origin/main
  log "sync: unresolvable conflict — this server's unsynced edits were saved to branch $branch in candor-data; continuing from candor-data's version"
  set_status error "conflict: edits saved to branch $branch"
  return 0
}

clone_or_pull_data() {
  if [ ! -d "$DATA_DIR/.git" ]; then
    log "cloning candor-data (first boot this container)"
    rm -rf "$DATA_DIR"
    # --depth 1: every boot on the free tier is a fresh container, and this
    # clone sits on the cold-start path. Only the tip is ever read, rebased on,
    # or pushed from, so the dashboard-edit/sweep history (which grows every
    # cycle) is dead weight here. Pull, rebase and push all work on a shallow
    # clone because the remote always holds the parent commits.
    if ! git clone --quiet --depth 1 --single-branch --branch main "$DATA_REMOTE" "$DATA_DIR"; then
      log "clone failed — will retry next cycle"
      set_status error "clone failed"
      return 1
    fi
    return 0
  fi
  log "pulling candor-data"
  rebase_onto_remote
}

# Whether a candor-data path is one this sync carries (inside DATA_PATHS, and
# not one of the never-synced files).
is_synced_path() {
  local path="$1" p
  is_unsynced_path "$path" && return 1
  for p in "${DATA_PATHS[@]}"; do
    if [ "$path" = "$p" ] || [ "${path#"$p"/}" != "$path" ]; then return 0; fi
  done
  return 1
}

# Files other writers (a sweep, a second machine) changed in candor-data since
# commit $1: every commit after it except this server's own "Dashboard edit"
# commits. Includes deletions. One path per line.
changed_by_others() {
  local from="$1" commit
  for commit in $(git -C "$DATA_DIR" rev-list --reverse "$from..HEAD" 2>/dev/null); do
    case "$(git -C "$DATA_DIR" log -1 --format=%s "$commit")" in
      "Dashboard edit "*) continue ;;
    esac
    git -C "$DATA_DIR" diff-tree --no-commit-id --name-only --no-renames -r "$commit"
  done | sort -u
}

# Copy candor-data onto the running app.
#
# The first time, everything is copied. After that, only the files OTHER
# writers changed since the last overlay (changed_by_others). Copying the whole
# tree back used to overwrite any edit the app made in the seconds between its
# push and this overlay with candor-data's older copy, and the next push then
# made the loss permanent. Files other writers deleted are deleted here too.
overlay_onto_app() {
  local from to path
  to=$(git -C "$DATA_DIR" rev-parse --verify --quiet HEAD) || return 0
  from=$(cat "$LAST_OVERLAID" 2>/dev/null)
  if [ -n "$from" ] && git -C "$DATA_DIR" merge-base --is-ancestor "$from" "$to" 2>/dev/null; then
    while IFS= read -r path; do
      [ -n "$path" ] || continue
      is_synced_path "$path" || continue
      if [ -e "$DATA_DIR/$path" ]; then
        mkdir -p "$REPO/$(dirname "$path")"
        cp -p "$DATA_DIR/$path" "$REPO/$path"
      else
        rm -f "$REPO/$path"
      fi
    done < <(changed_by_others "$from")
  else
    for p in "${DATA_PATHS[@]}"; do
      if [ -e "$DATA_DIR/$p" ]; then
        mkdir -p "$REPO/$(dirname "$p")"
        # shellcheck disable=SC2046
        rsync -a $(rsync_opts_for "$p") "$DATA_DIR/$p" "$REPO/$(dirname "$p")/"
      fi
    done
  fi
  echo "$to" > "$LAST_OVERLAID"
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
  # Workspaces: passable but not listable, and each one private. rsync restores
  # them root-owned with git's modes (755/644); an account's run user only gets
  # its own folder handed back (chown) when it next starts a run, so until then
  # only root may read any of them. chmod -R does not follow the symlinks into
  # the app's code.
  if [ -d "$REPO/workspaces" ]; then
    chmod 711 "$REPO/workspaces" 2>/dev/null
    find "$REPO/workspaces" -mindepth 1 -maxdepth 1 -type d -exec chmod -R go-rwx {} + 2>/dev/null
  fi
  return 0
}

push_writes_back() {
  [ -d "$DATA_DIR/.git" ] || return 0
  for p in "${DATA_PATHS[@]}"; do
    if [ -e "$REPO/$p" ]; then
      mkdir -p "$DATA_DIR/$(dirname "$p")"
      # shellcheck disable=SC2046
      rsync -a --delete $(rsync_opts_for "$p") "$REPO/$p" "$DATA_DIR/$(dirname "$p")/"
    fi
  done
  snapshot_databases
  # The sync log used to live in data/logs; drop the copy candor-data still has.
  git -C "$DATA_DIR" rm -q --ignore-unmatch -- data/logs/render-start.log >/dev/null 2>&1 || true

  git -C "$DATA_DIR" add -A
  if git -C "$DATA_DIR" diff --cached --quiet; then
    set_status ok
    return 0
  fi
  if ! git -C "$DATA_DIR" commit -m "Dashboard edit $(date -u +%Y-%m-%dT%H:%M:%SZ)" --quiet; then
    log "push-back: commit failed"
    set_status error "commit failed"
    return 1
  fi
  local attempt
  for attempt in 1 2 3; do
    rebase_onto_remote || return 1
    if git -C "$DATA_DIR" push --quiet origin main 2>/dev/null; then
      log "push-back: pushed dashboard edits to candor-data"
      set_status ok
      return 0
    fi
    sleep $((attempt * 2))
  done
  log "push-back: push failed — will retry next cycle"
  set_status error "push failed"
  return 1
}

# One sync at a time: the loop and the shutdown flush share this lock.
acquire_sync_lock() {
  local waited=0
  until mkdir "$SYNC_LOCK" 2>/dev/null; do
    [ "$waited" -ge "${1:-0}" ] && return 1
    sleep 1
    waited=$((waited + 1))
  done
  return 0
}
release_sync_lock() { rmdir "$SYNC_LOCK" 2>/dev/null || true; }

# The first clone and overlay (retried every cycle until one works). Pushing
# only starts after this succeeds, so the empty pre-overlay checkout can never
# be pushed over candor-data.
initial_sync() {
  clone_or_pull_data || return 1
  overlay_onto_app
  touch "$INITIAL_DONE"
  set_status ok
  log "=== render-start: initial sync done ==="
}

sync_loop() {
  log "=== render-start: initial sync (background) ==="
  acquire_sync_lock 600
  initial_sync
  release_sync_lock
  while true; do
    sleep "$SYNC_INTERVAL"
    [ -e "$STOPPING" ] && exit 0
    acquire_sync_lock 0 || continue
    if [ ! -e "$INITIAL_DONE" ]; then
      initial_sync
    else
      # Push first, then pull. The other order lost every dashboard edit: the
      # overlay rsyncs candor-data's older copy over the file the dashboard just
      # changed (rsync -a replaces any file whose size/mtime differ), so
      # push_writes_back then found nothing to commit. Reproduced locally against
      # a bare repo before this reorder; push_writes_back already rebases onto
      # whatever a sweep pushed meanwhile before it pushes.
      push_writes_back
      clone_or_pull_data && overlay_onto_app
    fi
    release_sync_lock
  done
}

# On SIGTERM (a deploy, a restart, the idle sleep) push what changed since the
# last cycle, then stop the server. Render waits maxShutdownDelaySeconds
# (render.yaml) before it kills the container.
NODE_PID=""
SYNC_PID=""
shutdown() {
  local code="${1:-0}" i
  trap - TERM INT
  touch "$STOPPING"
  log "=== render-start: shutting down — final push ==="
  acquire_sync_lock 25 || log "a sync cycle is still running; flushing anyway"
  [ -n "$SYNC_PID" ] && kill "$SYNC_PID" 2>/dev/null
  if [ -e "$INITIAL_DONE" ]; then
    push_writes_back || log "final push failed — edits since the last cycle may be lost"
  fi
  release_sync_lock
  if [ -n "$NODE_PID" ] && kill -0 "$NODE_PID" 2>/dev/null; then
    # The server runs in its own process group (setsid): stop it and next together.
    kill -TERM -- "-$NODE_PID" 2>/dev/null || kill -TERM "$NODE_PID" 2>/dev/null
    for i in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 "$NODE_PID" 2>/dev/null || break
      sleep 1
    done
  fi
  exit "$code"
}
trap 'shutdown 0' TERM INT

# Databases first, in the foreground, so the server never opens (and creates)
# an empty accounts database before the saved one is in place.
restore_databases

# The rest of the initial sync runs in the background instead of blocking the
# server start. Render routes the first request (the one that woke the free
# instance) only once the port is open, so a foreground clone added its whole
# duration to every cold start — for the public /welcome page, which reads no
# personal data at all. Pages are force-dynamic and read files per request, so
# signed-in pages pick the data up as soon as the overlay lands (a few seconds
# after boot).
sync_loop &
SYNC_PID=$!

lock_down_permissions

log "=== render-start: starting dashboard on port ${PORT:-3300} ==="
cd "$REPO/web" || exit 1
setsid ${CANDOR_SERVER_CMD:-node server.mjs start -p "${PORT:-3300}"} &
NODE_PID=$!
wait "$NODE_PID"
code=$?
# Reached only when the server exits by itself (a crash): save what we can.
log "server exited with status $code"
shutdown "$code"
