#!/bin/bash
# End-to-end test of scripts/render-start.sh against a local bare repo.
# Usage: rescue.sh <work dir> [render-start.sh to test]
set -uo pipefail
T="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"
"$HERE/setup.sh" "$T" ${2:+"$2"} >/dev/null
export TESTROOT="$T" APP="$T/app"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export CANDOR_APP_DIR="$T/app" CANDOR_SYNC_DATA_DIR="$T/data/live" CANDOR_SYNC_STATE_DIR="$T/data/state"
export CANDOR_DATA_PAT=x CANDOR_SYNC_SKIP_GIT_CONFIG=1 CANDOR_DATA_REMOTE_URL="$T/origin.git"
export CANDOR_SYNC_FETCH_CMD="$T/bin/fetch" CANDOR_DATA_SYNC_INTERVAL=1 CANDOR_SERVER_CMD="node $T/bin/server.mjs"
export PATH="$T/bin:$PATH"
fails=0
waitfor() { local i; for i in $(seq 1 240); do eval "$1" && return 0; sleep 0.5; done; return 1; }
check() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1"; fails=$((fails+1)); fi; }
origin_show() { git --git-dir="$T/origin.git" show "main:$1" 2>/dev/null; }
origin_has() { git --git-dir="$T/origin.git" cat-file -e "main:$1" 2>/dev/null; }
users_in_origin() { origin_show data/candor-accounts.db > "$T/o.db" && node -e 'const {DatabaseSync}=require("node:sqlite");console.log(new DatabaseSync(process.argv[1]).prepare("select count(*) n from users").get().n)' "$T/o.db"; }

bash "$T/app/scripts/render-start.sh" > "$T/run.log" 2>&1 &
PID=$!
waitfor 'grep -q "initial sync done" "$T/run.log"'
check "accounts db restored before the server started" '[ -f "$T/app/data/candor-accounts.db" ] && grep -q "restored data/candor-accounts.db" "$T/run.log"'
check "rolescore wal restored too" 'node -e "const {DatabaseSync}=require(\"node:sqlite\");process.exit(new DatabaseSync(process.argv[1],{readOnly:true}).prepare(\"select count(*) n from t\").get().n===1?0:1)" "$T/app/data/rolescore.db"'
check "initial overlay brought cv.md" '[ -f "$T/app/cv.md" ]'
check "log no longer overlaid into data/logs" '[ ! -e "$T/app/data/logs/render-start.log" ]'

# local edits: a lock dir that must never sync, and a tracker change
mkdir -p "$T/app/data/scan-history.tsv.lock"; echo pid > "$T/app/data/scan-history.tsv.lock/owner"
echo tmp > "$T/app/data/x.tmp"
waitfor '[ "$(users_in_origin)" -ge 3 ] && ! origin_has data/rolescore.db-wal'
check "server's new accounts reached candor-data as a snapshot" '[ "$(users_in_origin)" -ge 3 ]'
check "server's db file was never swapped out" 'grep -q "\"inodeStable\":true" "$T/server-state.json"'
check "lock dirs and temp files are not pushed" '! origin_has data/scan-history.tsv.lock/owner && ! origin_has data/x.tmp'
check "stale log and wal removed from candor-data" '! origin_has data/logs/render-start.log && ! origin_has data/rolescore.db-wal'
check "rolescore snapshot kept the row that was only in the wal" 'origin_show data/rolescore.db > "$T/r.db" && node -e "const {DatabaseSync}=require(\"node:sqlite\");process.exit(new DatabaseSync(process.argv[1],{readOnly:true}).prepare(\"select count(*) n from t\").get().n===1?0:1)" "$T/r.db"'
# wait for an overlay that came after candor-data dropped the stale -wal file
WALDEL=$(git --git-dir="$T/origin.git" log --format=%H --diff-filter=D -1 main -- data/rolescore.db-wal)
waitfor '[ -n "$WALDEL" ] && git --git-dir="$T/origin.git" merge-base --is-ancestor "$WALDEL" "$(cat "$T/data/state/last-overlaid" 2>/dev/null)" 2>/dev/null'
check "live database row survives the upstream wal cleanup" 'node -e "const {DatabaseSync}=require(\"node:sqlite\");process.exit(new DatabaseSync(process.argv[1],{readOnly:true}).prepare(\"select count(*) n from t\").get().n===1?0:1)" "$T/app/data/rolescore.db"'
check "status file says ok" 'grep -q "\"state\":\"ok\"" "$T/data/state/sync-status.json"'


# unresolvable: the sweep deletes the tracker while the dashboard edits it
rm -rf "$T/other"; git clone -q "$T/origin.git" "$T/other"
( cd "$T/other" && git rm -q data/applications.md && git commit -qm "sweep deletes tracker" && git push -q origin main )
echo "| 2 | Beta | Applied |" >> "$T/app/data/applications.md"
# Two correct outcomes, depending on whether the sync pulled the deletion before
# the edit landed: an unresolvable conflict saved to a rescue branch, or (the
# deletion already applied) the edit simply saved as the tracker's new content.
rescue_ref() { git --git-dir="$T/origin.git" for-each-ref --format="%(refname)" refs/heads/rescue | head -1; }
waitfor '[ -n "$(rescue_ref)" ] || origin_show data/applications.md | grep -q Beta'
if [ -n "$(rescue_ref)" ]; then
  check "dashboard edit saved to a rescue branch" 'git --git-dir="$T/origin.git" show "$(rescue_ref):data/applications.md" | grep -q Beta'
  waitfor 'grep -q "\"lastError\":\"conflict: edits saved to branch rescue/render-" "$T/data/state/sync-status.json" && grep -q "\"state\":\"ok\"" "$T/data/state/sync-status.json"'
  check "status keeps the conflict after later successes" 'grep -q "\"lastError\":\"conflict: edits saved to branch rescue/render-" "$T/data/state/sync-status.json" && grep -q "\"state\":\"ok\"" "$T/data/state/sync-status.json"'
else
  check "no conflict arose (the deletion was already applied); the edit was saved" 'origin_show data/applications.md | grep -q Beta'
fi
# syncing keeps working afterwards
echo "after rescue" >> "$T/app/cv.md"
waitfor 'origin_show cv.md | grep -q "after rescue"'
check "sync continues after the rescue" 'origin_show cv.md | grep -q "after rescue"'
kill -TERM "$PID"; wait "$PID"
echo "---- $fails failure(s)"
if [ "$fails" != 0 ]; then echo "---- run.log"; cat "$T/run.log"; exit 1; fi
