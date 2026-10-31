// Postings whose text never loaded are retried, not silently checked off.
// Run: node --test tests/apply-digest-marks-unread.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_UNREAD_RUNS, markDigestResults, parseUnread, unreadReason, withUnreadSummary } from '../scripts/apply-digest-marks.mjs';

const A = 'https://justjoin.it/job-offer/a';
const B = 'https://jobs.ashbyhq.com/x/b';
const C = 'https://justjoin.it/job-offer/c';
const PIPELINE = `## Pending\n- [ ] ${A} | Acme | Engineer\n- [ ] ${B} | Beta | Analyst\n- [ ] ${C} | Gamma | Dev — digest: unread (2026-11-01) — digest: unread (2026-11-02)\n`;
const RESULTS = new Map([
  [A, { verdict: 'SKIP', score: null }],
  [B, { verdict: 'FAIL', score: 2.5 }],
  [C, { verdict: 'SKIP', score: null }],
]);
const UNREAD = new Map([[A, 'browser not available'], [C, 'browser not available']]);

test('an unreadable posting stays in the queue, tagged, and is retried', () => {
  const { text, marked, retrying } = markDigestResults(PIPELINE, RESULTS, '2026-12-06', { unread: UNREAD });
  assert.match(text, new RegExp(`- \\[ \\] ${A.replace(/[./]/g, '\\$&')} \\| Acme \\| Engineer — digest: unread \\(2026-12-06\\)`));
  assert.match(text, /- \[x\] https:\/\/jobs\.ashbyhq\.com\/x\/b .* — digest: FAIL 2\.5\/5/, 'a scored posting is still checked off');
  assert.equal(retrying, 1);
  assert.equal(marked, 2);
});

test(`after ${MAX_UNREAD_RUNS} unread runs it is checked off as couldn't read`, () => {
  const { text } = markDigestResults(PIPELINE, RESULTS, '2026-12-06', { unread: UNREAD });
  assert.match(text, /- \[x\] https:\/\/justjoin\.it\/job-offer\/c .*digest: SKIP couldn't read \(2026-12-06\)/);
});

test('a SKIP that was a judgement (not a fetch failure) is checked off as before', () => {
  const { text } = markDigestResults(PIPELINE, RESULTS, '2026-12-06', { unread: new Map() });
  assert.match(text, /- \[x\] https:\/\/justjoin\.it\/job-offer\/a .* — digest: SKIP \(2026-12-06\)/);
});

test('fetch errors are grouped into plain reasons, and only real fetch failures count', () => {
  assert.equal(unreadReason("navigation error: browserType.launch: Executable doesn't exist at /home/runner"), 'browser not available');
  assert.equal(unreadReason('HTTP 403 Forbidden'), 'login wall or blocked');
  assert.equal(unreadReason('Timeout 15000ms exceeded'), 'timed out');
  const cache = JSON.stringify([
    { url: A, jdText: null, jdError: "browserType.launch: Executable doesn't exist" },
    { url: B, jdText: 'the posting text' },
    { url: C, jdText: null, localPdfPath: '/tmp/x.pdf' },
  ]);
  assert.deepEqual([...parseUnread(cache)], [[A, 'browser not available']]);
  assert.equal(parseUnread('not json').size, 0);
});

test("the digest says what couldn't be read, once", () => {
  const digest = '# Daily Digest — 2026-12-06\n\n## PASS\n\nNone today.\n';
  const once = withUnreadSummary(digest, UNREAD);
  assert.match(once, /## Couldn't read\n\n2 posting\(s\) couldn't be loaded.*2 browser not available.*2 justjoin\.it/s);
  assert.equal(withUnreadSummary(once, UNREAD), once, 'idempotent');
  assert.equal(withUnreadSummary(digest, new Map()), digest);
});
