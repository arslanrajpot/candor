#!/bin/bash
# Builds a fake candor-data origin (a local bare repo) and a fake /app for the
# scripts/render-start.sh tests. Usage: setup.sh <work dir> [render-start.sh to test]
set -euo pipefail
T="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
rm -rf "$T/origin.git" "$T/seed" "$T/app" "$T/data" "$T/other" "$T/bin"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
git init -q --bare -b main "$T/origin.git"
git init -q -b main "$T/seed"
cd "$T/seed"
mkdir -p data/logs data/cache workspaces/u1/data
printf '# CV\n' > cv.md
printf '| # | Company | Status |\n|---|---|---|\n| 1 | Acme | Evaluated |\n' > data/applications.md
printf 'old log\n' > data/logs/render-start.log
printf 'gone soon\n' > data/to-delete.txt
printf 'ws\n' > workspaces/u1/data/applications.md
node "$HERE/seed.mjs" "$T"
git add -A && git commit -qm seed && git push -q "$T/origin.git" main
mkdir -p "$T/app/scripts" "$T/app/web" "$T/app/data" "$T/bin"
cp "$REPO_ROOT/scripts/sqlite-snapshot.mjs" "$T/app/scripts/"
cp "${2:-$REPO_ROOT/scripts/render-start.sh}" "$T/app/scripts/render-start.sh"
# setsid shim (macOS has none)
printf '#!/bin/bash\nexec "$@"\n' > "$T/bin/setsid"
# fetch shim: serves files out of the origin repo like GitHub's contents API
cat > "$T/bin/fetch" <<'F'
#!/bin/bash
if git --git-dir="$TESTROOT/origin.git" cat-file -e "main:$1" 2>/dev/null; then
  git --git-dir="$TESTROOT/origin.git" show "main:$1" > "$2"; echo 200
else echo 404; fi
F
cp "$HERE/fake-server.mjs" "$T/bin/server.mjs"
chmod +x "$T/bin/"*
