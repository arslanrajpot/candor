// The unattended sweep's evaluation step on a plain model API (no tools):
// posting text → provider-eval.mjs (one API call) → the platform saves the
// report and tracker row. Runs against a local stand-in for Gemini's
// OpenAI-compatible endpoint and the real report/tracker scripts, in a
// throwaway data folder.
// Run: node --test tests/evaluate-queued-api.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateOne, pendingJobs, readQueue, readState, writeState } from '../scripts/evaluate-queued-api.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
// The throwaway data folder links to the real code with symlinks, which Windows
// runners can't create without extra rights; the logic under test is the same.
const skip = process.platform === 'win32' ? 'needs symlinks' : false;
const REPORT = [
  '<<report-md>>',
  '# Evaluation: Acme Robotics — Data Engineer',
  '',
  '**Date:** 2026-10-31',
  '**Score:** 3.8/5',
  '',
  '## A) Role Summary',
  'A data engineering role.',
  '',
  '## Machine Summary',
  '```yaml',
  'company: "Acme Robotics"',
  'role: "Data Engineer"',
  'score: 3.8',
  '```',
  '<</report-md>>',
  'VERDICT: 3.8/5 — solid fit, two gaps',
].join('\n');

let server;
let base;
let root;
let requests = [];

function sse(res, text) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (let i = 0; i < text.length; i += 80) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 80) } }] })}\n\n`);
  }
  res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 30000, completion_tokens: 900 } })}\n\n`);
  res.end('data: [DONE]\n\n');
}

before(async () => {
  if (skip) return;
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      requests.push({ auth: req.headers.authorization, model: parsed.model, user: parsed.messages?.[1]?.content ?? '' });
      if (parsed.messages?.[1]?.content?.includes('rate-limit-me')) {
        res.writeHead(429, { 'content-type': 'application/json' });
        return res.end('{"error":{"message":"RESOURCE_EXHAUSTED"}}');
      }
      if (parsed.messages?.[1]?.content?.includes('blacklisted.example')) {
        return sse(res, 'Stopping at the blacklist gate.\nneeds_confirmation: blacklist "Blocked Co" - rerun with "evaluate anyway" to evaluate');
      }
      sse(res, REPORT);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/v1`;

  // A data folder linked to the real code, like a hosted workspace.
  root = mkdtempSync(join(tmpdir(), 'queued-eval-'));
  for (const name of readdirSync(REPO)) {
    if (name.endsWith('.mjs') || ['lib', 'modes', 'templates', 'web', 'node_modules', 'providers', 'package.json'].includes(name)) {
      symlinkSync(join(REPO, name), join(root, name));
    }
  }
  mkdirSync(join(root, 'batch'), { recursive: true });
  symlinkSync(join(REPO, 'batch/batch-prompt.md'), join(root, 'batch/batch-prompt.md'));
  mkdirSync(join(root, 'data'), { recursive: true });
  mkdirSync(join(root, 'config'), { recursive: true });
  mkdirSync(join(root, 'reports'), { recursive: true });
  writeFileSync(join(root, 'cv.md'), '# CV -- Test Person\n\n## Work Experience\n### Example Co -- Remote\n**Data Engineer**\n2020-Present\n- Built pipelines.\n');
  writeFileSync(join(root, 'config/profile.yml'), 'candidate:\n  full_name: Test Person\n');
  writeFileSync(join(root, 'data/applications.md'), '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n');
  writeFileSync(join(root, 'batch/batch-input.tsv'), 'id\turl\tsource\tnotes\n1\thttps://jobs.example/acme/1\tdaily-digest\tx\n2\thttps://jobs.blacklisted.example/2\tdaily-digest\tx\n3\thttps://jobs.example/rate-limit-me\tdaily-digest\tx\n4\thttps://jobs.example/closed\tdaily-digest\tx\n');
});

after(() => {
  if (skip) return;
  server?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

const env = () => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CANDOR_PROVIDER_BASE_URL: base,
  CANDOR_PROVIDER_API_KEY: 'test-gemini-key',
  CANDOR_PROVIDER_MODEL: 'gemini-test-flash',
  CANDOR_PROVIDER_LABEL: 'Google Gemini',
});
const POSTING = 'Data Engineer at Acme Robotics. '.repeat(30);
const prefetch = async (url) =>
  url.includes('closed') ? { text: POSTING, via: 'ats-api', closed: 'Applications closed (canApply: false)' } : { text: url.includes('rate-limit-me') ? `${POSTING} rate-limit-me` : url.includes('blacklisted') ? `${POSTING} blacklisted.example` : POSTING, via: 'ats-api', closed: null };

test('a queued posting is evaluated through the API and lands in reports/ and the tracker', { skip, timeout: 120_000 }, async () => {
  const queue = readQueue(root);
  assert.equal(queue.length, 4);
  const { row, stop } = await evaluateOne({ job: queue[0], root, env: env(), today: '2026-10-31', deps: { prefetch } });
  assert.equal(stop, undefined);
  assert.equal(row.status, 'completed', row.error);
  assert.equal(row.score, '3.8');
  const report = readdirSync(join(root, 'reports')).find((f) => f.startsWith(`${row.reportNum}-`));
  assert.ok(report, 'report file saved');
  assert.match(readFileSync(join(root, 'reports', report), 'utf8'), /Acme Robotics — Data Engineer/);
  assert.match(readFileSync(join(root, 'data/applications.md'), 'utf8'), /Acme Robotics[\s\S]*Data Engineer[\s\S]*3\.8\/5/);
  assert.equal(requests[0].auth, 'Bearer test-gemini-key');
  assert.equal(requests[0].model, 'gemini-test-flash');
  assert.match(requests[0].user, /JD START/, 'the fetched posting text is in the prompt');
});

test('gate stops, closed postings and rate limits are recorded, not lost', { skip, timeout: 120_000 }, async () => {
  const queue = readQueue(root);
  const gated = await evaluateOne({ job: queue[1], root, env: env(), today: '2026-10-31', deps: { prefetch } });
  assert.equal(gated.row.status, 'needs_confirmation');
  assert.match(gated.row.error, /do-not-apply list/);
  const limited = await evaluateOne({ job: queue[2], root, env: env(), today: '2026-10-31', deps: { prefetch } });
  assert.equal(limited.row.status, 'failed');
  assert.equal(limited.stop, true, 'a rate limit stops the run so the rest stay queued');
  const closed = await evaluateOne({ job: queue[3], root, env: env(), today: '2026-10-31', deps: { prefetch } });
  assert.equal(closed.row.status, 'skipped');
  assert.match(closed.row.error, /closed/);
});

test('the state file decides what runs next: finished jobs never repeat, failures retry twice', { skip }, () => {
  const state = new Map([
    ['1', { id: '1', url: 'u1', status: 'completed', retries: 0 }],
    ['2', { id: '2', url: 'u2', status: 'needs_confirmation', retries: 0 }],
    ['3', { id: '3', url: 'u3', status: 'failed', retries: 1 }],
    ['4', { id: '4', url: 'u4', status: 'failed', retries: 2 }],
  ]);
  const queue = ['1', '2', '3', '4', '5'].map((id) => ({ id, url: `u${id}` }));
  assert.deepEqual(pendingJobs(queue, state, 10).map((j) => j.id), ['3', '5']);
  assert.deepEqual(pendingJobs(queue, state, 1).map((j) => j.id), ['3']);
  writeState(root, state);
  assert.equal(readState(root).get('3').retries, 1);
  assert.ok(existsSync(join(root, 'batch/batch-state.tsv')));
});
