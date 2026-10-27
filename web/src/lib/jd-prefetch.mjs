// Fetch a posting's text on the server, before the agent runs.
//
// The web "Evaluate" worker is deliberately headless with no shell and no
// browser, so it reads postings with WebFetch — which returns an empty shell
// for JavaScript-rendered boards (Greenhouse job-boards, Ashby, Workday…) and
// made every such evaluation end as "posting appears closed". The nightly
// digest/batch pipeline already solves this by fetching in a plain Node step
// and handing the agent text; this does the same for the button, using the
// same two core scripts, so the two paths cannot disagree about what a
// fetchable posting is:
//   1. fetch-jd.mjs        — the ATS's own public JSON API (exact body, free)
//   2. browser-extract.mjs — a rendered page, for everything else
// The agent still gets no new tools. Returns null on a miss, and the caller
// falls back to the old WebFetch path rather than inventing a posting.

import { execFile } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// A real posting body is several paragraphs; anything shorter is a consent
// wall, a login redirect or an unrendered shell, which must not be scored.
export const MIN_JD_CHARS = 400;
export const MAX_JD_CHARS = 20_000;

export function isHttpUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Did the rendered page end up on THIS posting? A closed job usually redirects
 * to the company's generic careers list, which is long enough to look like a
 * posting but is not one. The job's own id/slug (last path segment of the
 * requested URL) must survive into the final URL.
 */
export function landedOnSamePosting(requestedUrl, finalUrl) {
  try {
    const req = new URL(requestedUrl);
    const fin = new URL(finalUrl);
    const last = req.pathname.split("/").filter(Boolean).pop();
    if (!last) return true; // nothing distinguishing to compare
    return (fin.pathname + fin.search).includes(last) || fin.search === req.search && req.search !== "";
  } catch {
    return false;
  }
}

// Our own extractors add this line when the ATS says the posting no longer takes
// applications (browser-extract.mjs: Workday canApply:false, a filled Zoho record).
const EXTRACTOR_CLOSED_LINE = /^Applications closed\b.*$/m;
// The core liveness classifier's verdicts that are statements, not guesses: an
// explicit "no longer accepting applications"-style banner, or a stated
// application deadline that has passed. The weaker signals (no apply button, a
// thin page) stay out: a false "closed" would hide a live job.
const CLOSED_CODES = new Set(["expired_body", "deadline_passed"]);

async function loadGuard(root) {
  const mod = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(path.join(root, "liveness-browser.mjs")).href);
  return mod.validateUrlSecurity;
}

/** Why fetching this URL is refused (it resolves to a private address), or null. */
async function privateTargetReason(url, root, guard) {
  let check = guard;
  if (check === undefined) {
    try {
      check = await loadGuard(root);
    } catch {
      check = null; // no core checkout: the scripts' own hostname checks still apply
    }
  }
  if (!check) return null;
  try {
    await check(url);
    return null;
  } catch (err) {
    const message = String(err?.message ?? err);
    // Only the guard's own refusal blocks; a DNS failure is left to the fetch.
    return /Access denied|private|blocked/i.test(message) ? message : null;
  }
}

async function loadClassifier(root) {
  const mod = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(path.join(root, "liveness-core.mjs")).href);
  return mod.classifyLiveness;
}

/**
 * Why a fetched posting is closed, or null. The text is a full posting body,
 * so only explicit closure statements count.
 * @param {string} text
 * @param {string} url
 * @param {((input: object) => {code: string, reason: string}) | null} classify
 */
export function closedReason(text, url, classify) {
  const line = String(text).match(EXTRACTOR_CLOSED_LINE);
  if (line) return line[0].trim();
  if (!classify) return null;
  try {
    const verdict = classify({ status: 200, requestedUrl: url, finalUrl: url, bodyText: text });
    return verdict && CLOSED_CODES.has(verdict.code) ? verdict.reason : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} url
 * @param {string} root career-ops checkout (holds fetch-jd.mjs / browser-extract.mjs)
 * @param {{ exec?: typeof execFileAsync, classify?: Function | null }} [deps] injectable for tests
 * @returns {Promise<{ text: string, via: "ats-api" | "browser" | "blocked", closed: string | null, blocked?: string } | null>}
 *   `closed` explains why the posting is closed and `blocked` why the address is
 *   refused; either way the caller stops before spending anything.
 */
export async function prefetchJdText(url, root, deps = {}) {
  if (!isHttpUrl(url)) return null;
  // The address must be public. The scripts below check the hostname's text;
  // this resolves it, so a name pointing at this server or its network (or a
  // cloud metadata address) is refused before anything fetches it.
  const blocked = await privateTargetReason(url, root, deps.guard);
  if (blocked) return { text: "", via: "blocked", closed: null, blocked };
  const found = await fetchJdText(url, root, deps);
  if (!found) return null;
  let classify = deps.classify;
  if (classify === undefined) {
    try {
      classify = await loadClassifier(root);
    } catch {
      classify = null; // no core checkout: the extractor line is still checked
    }
  }
  return { ...found, closed: closedReason(found.text, url, classify) };
}

async function fetchJdText(url, root, { exec = execFileAsync } = {}) {
  if (!isHttpUrl(url)) return null;

  // Arguments go straight to the child (no shell), so a URL cannot inject a command.
  try {
    const { stdout } = await exec(process.execPath, [path.join(/* turbopackIgnore: true */ root, "fetch-jd.mjs"), url], {
      cwd: root,
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const text = String(stdout).trim();
    if (text.length >= MIN_JD_CHARS) return { text: text.slice(0, MAX_JD_CHARS), via: "ats-api" };
  } catch {
    // Expected for hosts without a public JD API — fall through to the browser.
  }

  try {
    const { stdout } = await exec(
      process.execPath,
      [path.join(/* turbopackIgnore: true */ root, "browser-extract.mjs"), url, "--mode", "jd", "--timeout", "15000"],
      { cwd: root, timeout: 45_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const parsed = JSON.parse(String(stdout));
    if (parsed?.url && !landedOnSamePosting(url, parsed.url)) return null; // redirected away: not this posting
    const body = String(parsed?.text ?? "").trim();
    const title = String(parsed?.title ?? "").trim();
    const text = title && !body.startsWith(title) ? `${title}\n\n${body}` : body;
    if (body.length >= MIN_JD_CHARS) return { text: text.slice(0, MAX_JD_CHARS), via: "browser" };
  } catch {
    // Browser unavailable or the page would not render — caller falls back.
  }

  return null;
}
