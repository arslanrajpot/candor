// Run: node --test tests/posting-presence.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOSED_AFTER, emptyPresence, parsePresence, presenceStatus, prunePresence, recordBoardFetch } from '../lib/posting-presence.mjs';

const A = 'https://boards.greenhouse.io/acme/jobs/1';
const B = 'https://boards.greenhouse.io/acme/jobs/2';
const tracked = new Set([A, B]);
const day = (n) => `2026-11-${String(n).padStart(2, '0')}`;

test('a posting that drops off its board is counted missing once a day, and comes back clean', () => {
  const s = emptyPresence();
  recordBoardFetch(s, { board: 'greenhouse:acme', listed: [A, B, 'https://other/3'], tracked, today: day(1) });
  assert.deepEqual(Object.keys(s.postings).sort(), [A, B], 'only inbox postings are tracked');
  recordBoardFetch(s, { board: 'greenhouse:acme', listed: [A], tracked, today: day(2) });
  recordBoardFetch(s, { board: 'greenhouse:acme', listed: [A], tracked, today: day(2) });
  assert.equal(s.postings[B].misses, 1, 'two scans on one day count once');
  recordBoardFetch(s, { board: 'greenhouse:acme', listed: [A], tracked, today: day(3) });
  assert.equal(presenceStatus(s.postings[B]), 'likely-closed');
  assert.equal(presenceStatus(s.postings[A]), 'open');
  recordBoardFetch(s, { board: 'greenhouse:acme', listed: [A, B], tracked, today: day(4) });
  assert.equal(s.postings[B].misses, 0, 'reappearing resets it');
});

test('after enough misses a posting is treated as closed', () => {
  const s = emptyPresence();
  recordBoardFetch(s, { board: 'b', listed: [A, B], tracked, today: day(1) });
  for (let d = 2; d < 2 + CLOSED_AFTER; d++) recordBoardFetch(s, { board: 'b', listed: [A], tracked, today: day(d) });
  assert.equal(presenceStatus(s.postings[B]), 'closed');
});

test('an empty listing is never evidence, and other boards are left alone', () => {
  const s = emptyPresence();
  recordBoardFetch(s, { board: 'b', listed: [A, B], tracked, today: day(1) });
  recordBoardFetch(s, { board: 'b', listed: [], tracked, today: day(2) });
  recordBoardFetch(s, { board: 'other', listed: ['https://x/9'], tracked, today: day(2) });
  assert.equal(s.postings[A].misses, 0);
  assert.equal(s.postings[B].misses, 0);
});

test('postings that left the inbox or went unseen for long are forgotten', () => {
  const s = emptyPresence();
  recordBoardFetch(s, { board: 'b', listed: [A, B], tracked, today: '2026-09-01' });
  prunePresence(s, { tracked: new Set([A]), today: '2026-09-02' });
  assert.deepEqual(Object.keys(s.postings), [A]);
  prunePresence(s, { tracked: new Set([A]), today: '2026-12-01' });
  assert.deepEqual(Object.keys(s.postings), []);
});

test('an unreadable file starts fresh instead of failing the scan', () => {
  assert.deepEqual(parsePresence('{broken'), emptyPresence());
  assert.deepEqual(parsePresence(JSON.stringify({ version: 2 })), emptyPresence());
});

test('a scan records presence for pending inbox postings only, in its own file', async () => {
  const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { recordPostingPresence } = await import('../scan.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'presence-scan-'));
  const pipelinePath = join(dir, 'pipeline.md');
  const statusPath = join(dir, 'posting-status.json');
  writeFileSync(pipelinePath, `## Pending\n- [ ] ${A} | Acme | Engineer\n- [x] ${B} | Acme | Analyst — digest: FAIL 2.0/5\n`);
  await recordPostingPresence([{ board: 'greenhouse:Acme', listed: [A, B] }], { pipelinePath, statusPath, today: day(1) });
  await recordPostingPresence([{ board: 'greenhouse:Acme', listed: [B] }], { pipelinePath, statusPath, today: day(2) });
  const state = JSON.parse(readFileSync(statusPath, 'utf8'));
  assert.deepEqual(Object.keys(state.postings), [A], 'a checked-off posting is not tracked');
  assert.equal(state.postings[A].misses, 1);
});
