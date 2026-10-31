#!/usr/bin/env node
/**
 * apply-digest-marks.mjs — zero-token write-back step for daily-digest-sweep.sh.
 *
 * The digest agent used to mark each scored posting in data/pipeline.md itself
 * via the Edit tool, one line at a time. At ~25 lines/run that consistently
 * tempted the agent into writing and asking to run a bulk Python script
 * instead (Bash is deliberately not in its --allowedTools — see
 * daily-digest-sweep.sh's header comment on why) — which then needed a human
 * to approve and run by hand, so most days' scored postings silently stayed
 * unmarked and were rescored at full cost the next day (#rediscovered
 * 2026-11-21: this had been happening since at least 2026-11-14).
 *
 * This mirrors apply-shortlist-skips.mjs's fix for the same shape of problem:
 * the agent only WRITES data/digest-results-{date}.json (one Write call, a
 * tool it already has), and this script applies the marks deterministically:
 *   `- [ ] <url> ...`  ->  `- [x] <url> ... — digest: PASS 4.2/5 (2026-11-21)`
 *   `- [ ] <url> ...`  ->  `- [x] <url> ... — digest: SKIP (2026-11-21)`
 * Only lines still unchecked are touched, and only for a URL present in the
 * results file — nothing is ever marked on a guess.
 *
 *   node scripts/apply-digest-marks.mjs --date YYYY-MM-DD [--root DIR] [--dry-run]
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { isMainModule } from '../lib/is-main-module.mjs';

const USAGE = `Usage: node scripts/apply-digest-marks.mjs --date YYYY-MM-DD [--root DIR] [--dry-run]

  --date YYYY-MM-DD   The digest date to apply marks for (default: today)
  --root DIR          Data root to read/write (default: the repository this script lives in)
  --dry-run           Report what would be marked without writing pipeline.md
  --help, -h          Show this message and exit
`;

/**
 * @param {string} json - the digest-results-{date}.json contents
 * @returns {Map<string, {verdict: string, score: number|null}>}
 */
export function parseDigestResults(json) {
  const rows = JSON.parse(json);
  const out = new Map();
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    if (!row || typeof row.url !== 'string' || typeof row.verdict !== 'string') continue;
    const score = typeof row.score === 'number' && Number.isFinite(row.score) ? row.score : null;
    out.set(row.url, { verdict: row.verdict.toUpperCase(), score });
  }
  return out;
}

/**
 * A SKIP whose posting text never loaded (a fetch failure, not a judgement) is
 * retried instead of being checked off: it stays unchecked, tagged
 * "digest: unread", so tomorrow's shortlist offers it again. After this many
 * unread runs it is checked off as "couldn't read", so a dead link can't loop
 * forever. Before this, every unreadable posting (most non-ATS boards, while
 * the sweep had no browser) was checked off as SKIP and never looked at again.
 */
export const MAX_UNREAD_RUNS = 3;

/** Group a fetch error into a short reason for the digest. */
export function unreadReason(jdError) {
  const e = String(jdError ?? '');
  if (/Executable doesn't exist|browserType\.launch|playwright install/i.test(e)) return 'browser not available';
  if (/40[13]|login|sign.?in|captcha|access denied|forbidden|bot/i.test(e)) return 'login wall or blocked';
  if (/timeout|timed out/i.test(e)) return 'timed out';
  if (/404|410|not found|closed|no longer/i.test(e)) return 'gone';
  return 'other';
}

/**
 * URLs whose text the pre-fetch couldn't load, from digest-jd-cache-{date}.json.
 * @param {string} json
 * @returns {Map<string, string>} url -> reason
 */
export function parseUnread(json) {
  const out = new Map();
  let rows;
  try {
    rows = JSON.parse(json);
  } catch {
    return out;
  }
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row.url !== 'string') continue;
    if (row.jdText || row.localPdfPath || !row.jdError) continue;
    out.set(row.url, unreadReason(row.jdError));
  }
  return out;
}

/**
 * Add a "Couldn't read" line to the day's digest, so postings that never
 * loaded are visible instead of silently skipped. Idempotent per date.
 * @param {string} digestMd
 * @param {Map<string, string>} unread url -> reason (only those this run handled)
 */
export function withUnreadSummary(digestMd, unread) {
  if (!unread.size || /^## Couldn't read$/m.test(digestMd)) return digestMd;
  const byReason = new Map();
  for (const reason of unread.values()) byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  const hosts = new Map();
  for (const url of unread.keys()) {
    let host = 'unknown';
    try { host = new URL(url).hostname; } catch { /* keep unknown */ }
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
  }
  const list = (m) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ');
  return `${digestMd.replace(/\s*$/, '')}\n\n## Couldn't read\n\n${unread.size} posting(s) couldn't be loaded, so they weren't scored: ${list(byReason)}. Sites: ${list(hosts)}. Each is retried on the next run${MAX_UNREAD_RUNS > 1 ? ` (up to ${MAX_UNREAD_RUNS} tries)` : ''}.\n`;
}

/**
 * @param {string} pipelineMd
 * @param {Map<string, {verdict: string, score: number|null}>} results url -> {verdict, score}
 * @param {string} date - YYYY-MM-DD, for the appended suffix
 * @param {{ unread?: Map<string, string> }} [opts] postings whose text never loaded
 * @returns {{ text: string, marked: number, retrying: number }}
 */
export function markDigestResults(pipelineMd, results, date, { unread = new Map() } = {}) {
  let marked = 0;
  let retrying = 0;
  const text = pipelineMd
    .split('\n')
    .map((line) => {
      const m = line.match(/^- \[ \] (https?:\/\/\S+)(.*)$/);
      if (!m || !results.has(m[1])) return line;
      const { verdict, score } = results.get(m[1]);
      if (verdict === 'SKIP' && unread.has(m[1])) {
        const runs = (m[2].match(/— digest: unread \(/g) || []).length + 1;
        if (runs < MAX_UNREAD_RUNS) {
          retrying++;
          return `- [ ] ${m[1]}${m[2]} — digest: unread (${date})`;
        }
        marked++;
        return `- [x] ${m[1]}${m[2]} — digest: SKIP couldn't read (${date})`;
      }
      const suffix =
        verdict === 'SKIP' || score === null
          ? ` — digest: SKIP (${date})`
          : ` — digest: ${verdict} ${score.toFixed(1)}/5 (${date})`;
      marked++;
      return `- [x] ${m[1]}${m[2]}${suffix}`;
    })
    .join('\n');
  return { text, marked, retrying };
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }
  const dryRun = argv.includes('--dry-run');
  const rootIdx = argv.indexOf('--root');
  const root = rootIdx >= 0 ? argv[rootIdx + 1] : join(dirname(fileURLToPath(import.meta.url)), '..');
  const dateIdx = argv.indexOf('--date');
  const date = dateIdx >= 0 ? argv[dateIdx + 1] : new Date().toISOString().slice(0, 10);

  const resultsPath = join(root, 'data', `digest-results-${date}.json`);
  const pipelinePath = join(root, 'data', 'pipeline.md');
  if (!existsSync(resultsPath) || !existsSync(pipelinePath)) {
    console.log('apply-digest-marks: nothing to do (missing digest-results file or pipeline.md)');
    return;
  }

  const results = parseDigestResults(readFileSync(resultsPath, 'utf8'));
  const cachePath = join(root, 'data', `digest-jd-cache-${date}.json`);
  const allUnread = existsSync(cachePath) ? parseUnread(readFileSync(cachePath, 'utf8')) : new Map();
  // Only postings this run actually reported as SKIP.
  const unread = new Map([...allUnread].filter(([url]) => results.get(url)?.verdict === 'SKIP'));
  const { text, marked, retrying } = markDigestResults(readFileSync(pipelinePath, 'utf8'), results, date, { unread });
  if (!dryRun && (marked > 0 || retrying > 0)) {
    const tmp = `${pipelinePath}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, pipelinePath);
  }
  const digestPath = join(root, 'reports', `daily-digest-${date}.md`);
  if (!dryRun && unread.size && existsSync(digestPath)) {
    const before = readFileSync(digestPath, 'utf8');
    const after = withUnreadSummary(before, unread);
    if (after !== before) {
      writeFileSync(`${digestPath}.tmp`, after);
      renameSync(`${digestPath}.tmp`, digestPath);
    }
  }
  console.log(
    `apply-digest-marks: ${results.size} result(s), ${marked} pending line(s) ${dryRun ? 'would be ' : ''}marked, ${retrying} unread posting(s) kept for a retry`,
  );
}

if (isMainModule(import.meta.url)) main();
