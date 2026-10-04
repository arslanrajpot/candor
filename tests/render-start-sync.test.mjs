// End-to-end tests of scripts/render-start.sh, the Render entrypoint that keeps
// the app's data in sync with the private candor-data repo. They run the real
// script against a local bare repo and a stand-in server (tests/render-start/):
// databases restored before the server starts and pushed as snapshots (never
// swapped out under the open connection), conflicts with a concurrent writer
// resolved or saved to a rescue branch, upstream deletions applied without ever
// touching a live -wal file, nothing excluded leaking into git, and a final
// push on shutdown. Needs bash, git and rsync, so it is skipped on Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = join(dirname(fileURLToPath(import.meta.url)), 'render-start');
const has = (cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0;
const skip = process.platform === 'win32' ? 'needs bash' : !has('rsync') ? 'needs rsync' : !has('git') ? 'needs git' : false;

for (const [name, script] of [
  ['restore, snapshots, conflicts, deletions and shutdown push', 'sync.sh'],
  ['an unresolvable conflict is saved to a rescue branch and syncing continues', 'rescue.sh'],
]) {
  test(`render-start.sh: ${name}`, { skip, timeout: 420_000 }, () => {
    const work = mkdtempSync(join(tmpdir(), 'render-start-'));
    try {
      const run = spawnSync('bash', [join(HERE, script), work], { encoding: 'utf8', timeout: 400_000 });
      const out = `${run.stdout}${run.stderr}`;
      // On failure show the failed checks and the end of the script's log, not every line.
      const summary = () => {
        const lines = out.split("\n");
        const fails = lines.filter((l) => l.startsWith("FAIL "));
        const log = lines.slice(lines.indexOf("---- run.log") + 1).slice(-40);
        return [`exit ${run.status}${run.signal ? ` (${run.signal})` : ""}`, ...fails, "--- log tail:", ...log].join("\n");
      };
      assert.equal(run.status, 0, summary());
      assert.match(out, /---- 0 failure\(s\)/, summary());
    } finally {
      spawnSync('pkill', ['-f', join(work, 'bin', 'server.mjs')]);
      rmSync(work, { recursive: true, force: true });
    }
  });
}
