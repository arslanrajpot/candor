#!/usr/bin/env node
/**
 * send-morning-digest.mjs — email the owner what the morning sweep found.
 *
 * Runs at the end of the shortlist sweep (.github/workflows/sweeps.yml), after
 * the day's triage and full evaluations are saved. It only reads files the
 * sweep already wrote; nothing new is stored:
 *   - batch/batch-state.tsv          full evaluations completed today (score, report)
 *   - data/digest-results-<date>.json the triage's PASS / MARGINAL / FAIL / SKIP
 *   - data/digest-jd-cache-<date>.json company and title for each posting
 *   - data/scan-history.tsv          postings first seen today
 *
 * One email, sent through Brevo's HTTP API (the same service the app uses for
 * account email). Titles and scores and links only: no CV text, no report
 * contents. Company names come from scraped postings, so everything is escaped.
 * By default nothing is sent on a day with no matches; config/profile.yml
 * `digest: { email_when_empty: true }` sends a short "nothing today" instead.
 * A failed send is logged and never fails the sweep.
 *
 *   node scripts/send-morning-digest.mjs [--date YYYY-MM-DD] [--root DIR] [--dry-run]
 *
 * Env: BREVO_API_KEY, CANDOR_MAIL_FROM, DIGEST_EMAIL_TO, CANDOR_PUBLIC_URL (links).
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { loadYaml } from '../lib/yaml-document.mjs';
import { getProfilePath } from '../path-resolver.mjs';
import { isMainModule } from '../lib/is-main-module.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const USAGE = `Usage: node scripts/send-morning-digest.mjs [--date YYYY-MM-DD] [--root DIR] [--dry-run]

Emails today's sweep results: roles fully evaluated (with score and a link to
the report), the triage's strong and marginal matches, and how many postings
were scanned or couldn't be read. --dry-run prints the email instead.
Env: BREVO_API_KEY, CANDOR_MAIL_FROM, DIGEST_EMAIL_TO, CANDOR_PUBLIC_URL.`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
const json = (path) => {
  try {
    return JSON.parse(read(path) ?? 'null');
  } catch {
    return null;
  }
};

/** Everything the email says, gathered from the sweep's own files. */
export function collectDigest(root, date) {
  const cache = json(join(root, 'data', `digest-jd-cache-${date}.json`));
  const names = new Map((Array.isArray(cache) ? cache : []).map((r) => [r?.url, { company: r?.company ?? '', title: r?.title ?? '' }]));

  const results = json(join(root, 'data', `digest-results-${date}.json`));
  const triage = { PASS: [], MARGINAL: [], FAIL: 0, SKIP: 0 };
  for (const r of Array.isArray(results) ? results : []) {
    const verdict = String(r?.verdict ?? '').toUpperCase();
    if (verdict === 'PASS' || verdict === 'MARGINAL') {
      triage[verdict].push({ url: r.url, score: typeof r.score === 'number' ? r.score : null, ...(names.get(r.url) ?? { company: '', title: '' }) });
    } else if (verdict === 'FAIL') triage.FAIL += 1;
    else if (verdict === 'SKIP') triage.SKIP += 1;
  }
  for (const list of [triage.PASS, triage.MARGINAL]) list.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  // Full evaluations completed today (batch-state.tsv: id url status started completed report score error retries).
  const evaluated = [];
  const state = read(join(root, 'batch', 'batch-state.tsv'));
  const reports = existsSync(join(root, 'reports')) ? readdirSync(join(root, 'reports')) : [];
  for (const line of (state ?? '').split('\n').slice(1)) {
    const [, url, status, , completed, reportNum, score] = line.split('\t');
    if (status !== 'completed' || !String(completed).startsWith(date) || !/^\d+$/.test(reportNum ?? '')) continue;
    const file = reports.find((f) => f.startsWith(`${reportNum}-`) && f.endsWith('.md'));
    const title = file ? (read(join(root, 'reports', file)) ?? '').match(/^#\s+Evaluation:\s+(.+?)\s+(?:—|--|–|-)\s+(.+)$/m) : null;
    const known = names.get(url) ?? { company: '', title: '' };
    evaluated.push({
      url,
      reportNum,
      score: Number.isFinite(Number(score)) ? Number(score) : null,
      company: title?.[1] ?? known.company,
      title: title?.[2] ?? known.title,
    });
  }
  evaluated.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  let scanned = 0;
  for (const line of (read(join(root, 'data', 'scan-history.tsv')) ?? '').split('\n')) {
    const cells = line.split('\t');
    if (cells[1] === date && String(cells[5] ?? '').startsWith('added')) scanned += 1;
  }
  const unread = (Array.isArray(cache) ? cache : []).filter((r) => r && !r.jdText && !r.localPdfPath && r.jdError).length;
  return { date, evaluated, triage, scanned, unread };
}

export function emailWhenEmpty(root) {
  try {
    const profile = loadYaml(read(getProfilePath(root)) ?? '');
    return profile?.digest?.email_when_empty === true;
  } catch {
    return false;
  }
}

/** The score a full evaluation must reach to be worth applying to (web: APPLY_LINE). */
export const APPLY_LINE = 4.0;

/** Subject, plain text and HTML for the day, or null when there's nothing to say. */
export function composeDigest(d, { baseUrl = '', whenEmpty = false } = {}) {
  // Each role appears once, with its best information: a role that was fully
  // evaluated shows only its final score, not its quick score as well.
  const evaluatedUrls = new Set(d.evaluated.map((r) => r.url));
  const apply = d.evaluated.filter((r) => r.score !== null && r.score >= APPLY_LINE);
  const below = d.evaluated.filter((r) => !(r.score !== null && r.score >= APPLY_LINE));
  const pending = d.triage.PASS.filter((r) => !evaluatedUrls.has(r.url));
  const possible = d.triage.MARGINAL.filter((r) => !evaluatedUrls.has(r.url));
  const hasNews = d.evaluated.length + pending.length + possible.length > 0;
  if (!hasNews && !whenEmpty) return null;
  const site = String(baseUrl).replace(/\/+$/, '');
  const reportLink = (n) => (site ? `${site}/pipeline/${Number(n)}` : '');
  const role = (r) => [r.company, r.title].filter(Boolean).join(', ') || r.url;
  const score = (s) => (s === null ? '' : `${s.toFixed(1)}/5`);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  const subject = apply.length
    ? `Candor: ${plural(apply.length, 'role')} worth applying to today`
    : d.evaluated.length
      ? `Candor: ${plural(d.evaluated.length, 'role')} fully evaluated today, none above ${APPLY_LINE.toFixed(1)}`
      : pending.length
        ? `Candor: ${plural(pending.length, 'strong match', 'strong matches')} today`
        : possible.length
          ? `Candor: ${plural(possible.length, 'possible match', 'possible matches')} today`
          : 'Candor: nothing new worth applying to today';

  const checked = d.triage.PASS.length + d.triage.MARGINAL.length + d.triage.FAIL + d.triage.SKIP;
  const footer = [
    `${plural(d.scanned, 'new posting')} found today`,
    `${checked} quick-scored (today's and earlier ones still waiting)`,
    `${d.triage.FAIL} not a fit`,
    `${d.unread} couldn't be read`,
  ].join(' · ');
  const text = [];
  const html = [`<div style="font-family:system-ui,sans-serif;max-width:560px;color:#111">`];
  const section = (heading, note, rows, line, htmlLine) => {
    if (!rows.length) return;
    text.push(`${heading} (${rows.length})`, note, ...rows.map(line), '');
    html.push(
      `<h3 style="margin:18px 0 2px">${esc(heading)} (${rows.length})</h3><p style="margin:0 0 6px;color:#666;font-size:13px">${esc(note)}</p><ul style="padding-left:18px;margin:0">`,
      ...rows.map(htmlLine),
      '</ul>',
    );
  };
  const reportText = (r) => `- ${role(r)}: ${score(r.score)}${reportLink(r.reportNum) ? ` — ${reportLink(r.reportNum)}` : ''}`;
  const reportHtml = (r) => `<li><strong>${esc(role(r))}</strong>: ${esc(score(r.score))}${reportLink(r.reportNum) ? ` · <a href="${esc(reportLink(r.reportNum))}">report</a>` : ''}</li>`;
  const postingText = (r) => `- ${role(r)}: ${score(r.score)} — ${r.url}`;
  const postingHtml = (r) => `<li>${esc(role(r))}: ${esc(score(r.score))} · <a href="${esc(r.url)}">posting</a></li>`;
  section('Apply to these', `Fully evaluated and at or above the apply line (${APPLY_LINE.toFixed(1)}/5). Read the report, then apply.`, apply, reportText, reportHtml);
  section('Evaluated, below the apply line', 'The full evaluation found real gaps. The report says which.', below, reportText, reportHtml);
  section('Strong quick scores, full evaluation pending', 'Passed the quick check; queued for a full evaluation on a later run. Or evaluate one now from the dashboard.', pending, postingText, postingHtml);
  section('Possible matches', 'A quick score just under the bar; not evaluated automatically. Evaluate one yourself if it interests you.', possible, postingText, postingHtml);
  if (!hasNews) {
    text.push('Nothing today scored well enough to suggest applying.', '');
    html.push('<p>Nothing today scored well enough to suggest applying.</p>');
  }
  text.push(footer, site ? `Open your pipeline: ${site}/pipeline` : '', 'Nothing was applied to. You review and apply yourself.');
  html.push(
    `<p style="color:#666;font-size:13px;margin-top:20px">${esc(footer)}${site ? ` · <a href="${esc(site)}/pipeline">open your pipeline</a>` : ''}<br>Nothing was applied to. You review and apply yourself.</p></div>`,
  );
  return { subject, text: text.filter((l) => l !== null).join('\n').trim(), html: html.join('') };
}

/** Send through Brevo's transactional email API. */
export async function sendDigest({ key, from, to, subject, text, html }, fetchImpl = fetch) {
  const res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: { name: 'Candor', email: from }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Brevo refused the email (status ${res.status})`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const root = arg('--root') || env.CAREER_OPS_ROOT || ROOT;
  const date = arg('--date') || new Date().toISOString().slice(0, 10);
  const dryRun = argv.includes('--dry-run');

  const email = composeDigest(collectDigest(root, date), { baseUrl: env.CANDOR_PUBLIC_URL, whenEmpty: emailWhenEmpty(root) });
  if (!email) {
    console.log(`morning digest: nothing new on ${date}, no email sent.`);
    return 0;
  }
  if (dryRun) {
    console.log(`Subject: ${email.subject}\n\n${email.text}`);
    return 0;
  }
  const key = env.BREVO_API_KEY || env.CANDOR_BREVO_API_KEY;
  const from = env.CANDOR_MAIL_FROM;
  const to = env.DIGEST_EMAIL_TO;
  if (!key || !from || !to) {
    console.log('morning digest: BREVO_API_KEY, CANDOR_MAIL_FROM and DIGEST_EMAIL_TO must be set; not sending.');
    return 0;
  }
  try {
    await sendDigest({ key, from, to, ...email });
    console.log(`morning digest: sent "${email.subject}".`);
  } catch (err) {
    console.log(`morning digest: could not send (${err?.message || err}). The sweep's results are saved regardless.`);
  }
  return 0;
}

if (isMainModule(import.meta.url)) {
  main().then((code) => process.exit(code));
}
