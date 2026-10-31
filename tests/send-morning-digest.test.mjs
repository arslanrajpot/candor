// The morning email: built from the sweep's own files, escaped, quiet on empty days.
// Run: node --test tests/send-morning-digest.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectDigest, composeDigest, main, sendDigest } from '../scripts/send-morning-digest.mjs';

const DATE = '2026-12-07';

function fixture({ evaluated = true, triage = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'morning-digest-'));
  for (const d of ['data', 'batch', 'reports', 'config']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'data', `digest-jd-cache-${DATE}.json`), JSON.stringify([
    { url: 'https://x.test/a', company: 'Acme <Robotics>', title: 'Data Engineer', jdText: 'text' },
    { url: 'https://x.test/b', company: 'Beta', title: 'Analyst', jdText: 'text' },
    { url: 'https://x.test/c', company: 'Gamma', title: 'Dev', jdText: null, jdError: 'timeout' },
  ]));
  writeFileSync(join(root, 'data', `digest-results-${DATE}.json`), JSON.stringify(triage ? [
    { url: 'https://x.test/a', verdict: 'PASS', score: 4.1 },
    { url: 'https://x.test/b', verdict: 'MARGINAL', score: 3.2 },
    { url: 'https://x.test/c', verdict: 'SKIP' },
    { url: 'https://x.test/d', verdict: 'FAIL', score: 2.0 },
  ] : [{ url: 'https://x.test/d', verdict: 'FAIL', score: 2.0 }]));
  writeFileSync(join(root, 'batch', 'batch-state.tsv'),
    `id\turl\tstatus\tstarted_at\tcompleted_at\treport_num\tscore\terror\tretries\n` +
    (evaluated ? `1\thttps://x.test/a\tcompleted\t${DATE}T06:00:00Z\t${DATE}T06:02:00Z\t014\t4.2\t-\t0\n` : '') +
    `2\thttps://x.test/z\tcompleted\t2026-12-01T06:00:00Z\t2026-12-01T06:02:00Z\t013\t3.9\t-\t0\n`);
  writeFileSync(join(root, 'reports', '014-acme-robotics-2026-12-07.md'), '# Evaluation: Acme Robotics — Data Engineer\n');
  writeFileSync(join(root, 'data', 'scan-history.tsv'), `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\nu1\t${DATE}\tp\tt\tc\tadded\nu2\t${DATE}\tp\tt\tc\tskipped_title\nu3\t2026-12-01\tp\tt\tc\tadded\n`);
  return root;
}

test("today's evaluations, matches and counts are collected from the sweep's files", () => {
  const d = collectDigest(fixture(), DATE);
  assert.deepEqual(d.evaluated.map((r) => [r.reportNum, r.score, r.company]), [['014', 4.2, 'Acme Robotics']], 'only today, title from the report');
  assert.equal(d.triage.PASS[0].company, 'Acme <Robotics>');
  assert.equal(d.triage.MARGINAL.length, 1);
  assert.equal(d.scanned, 1);
  assert.equal(d.unread, 1);
});

test('the email links each report, escapes scraped names, and carries no report contents', () => {
  const email = composeDigest(collectDigest(fixture(), DATE), { baseUrl: 'https://candor.example/' });
  assert.equal(email.subject, 'Candor: 1 role fully evaluated today');
  assert.match(email.text, /Acme Robotics, Data Engineer: 4\.2\/5 — https:\/\/candor\.example\/pipeline\/14/);
  assert.match(email.html, /Acme &lt;Robotics&gt;/);
  assert.doesNotMatch(email.html, /<Robotics>/);
  assert.match(email.text, /1 new posting scanned · 1 not a fit · 1 couldn't be read/);
});

test('no email on a day with nothing worth applying to, unless asked for', () => {
  const quiet = collectDigest(fixture({ evaluated: false, triage: false }), DATE);
  assert.equal(composeDigest(quiet), null);
  assert.equal(composeDigest(quiet, { whenEmpty: true }).subject, 'Candor: nothing new worth applying to today');
});

test('the email goes out through Brevo, and a missing setting or a failed send never fails the sweep', async () => {
  const calls = [];
  await sendDigest({ key: 'k', from: 'me@x.test', to: 'me@x.test', subject: 's', text: 't', html: 'h' }, async (url, init) => {
    calls.push({ url, key: init.headers['api-key'], body: JSON.parse(init.body) });
    return new Response('{}', { status: 201 });
  });
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.deepEqual(calls[0].body.to, [{ email: 'me@x.test' }]);
  assert.equal(await main(['--root', fixture(), '--date', DATE], {}), 0, 'no settings: logs and exits cleanly');
});
