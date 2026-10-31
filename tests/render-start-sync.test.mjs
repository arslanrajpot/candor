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
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = join(dirname(fileURLToPath(import.meta.url)), 'render-start');
const has = (cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0;
const skip = process.platform === 'win32' ? 'needs bash' : !has('rsync') ? 'needs rsync' : !has('git') ? 'needs git' : false;

// Both scenarios run at once: each is mostly waiting on the script's sync
// cycles, and one after the other they ran past the suite budget under a
// loaded parallel test run.
function runScenario(script) {
  const work = mkdtempSync(join(tmpdir(), 'render-start-'));
  return new Promise((resolve) => {
    const child = spawn('bash', [join(HERE, script), work], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), 100_000);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      spawnSync('pkill', ['-f', join(work, 'bin', 'server.mjs')]);
      // A stand-in server may still be writing as it stops: retry, and never
      // let cleanup decide the test.
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        /* the OS temp folder is cleaned eventually */
      }
      resolve({ status, signal, out });
    });
  });
}

function summary({ status, signal, out }) {
  const lines = out.split('\n');
  const fails = lines.filter((l) => l.startsWith('FAIL '));
  const log = lines.slice(lines.indexOf('---- run.log') + 1).slice(-40);
  return [`exit ${status}${signal ? ` (${signal})` : ''}`, ...fails, '--- log tail:', ...log].join('\n');
}

test('render-start.sh: restore, snapshots, conflicts, deletions, shutdown push, and the rescue branch', { skip, timeout: 110_000 }, async () => {
  const [sync, rescue] = await Promise.all([runScenario('sync.sh'), runScenario('rescue.sh')]);
  assert.equal(sync.status, 0, summary(sync));
  assert.match(sync.out, /---- 0 failure\(s\)/, summary(sync));
  assert.equal(rescue.status, 0, summary(rescue));
  assert.match(rescue.out, /---- 0 failure\(s\)/, summary(rescue));
});
