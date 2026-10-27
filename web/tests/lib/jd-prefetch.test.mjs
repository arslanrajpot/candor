import { test } from "node:test";
import assert from "node:assert/strict";
import { prefetchJdText, landedOnSamePosting, isHttpUrl, MIN_JD_CHARS } from "../../src/lib/jd-prefetch.mjs";

const URL_ = "https://boards.greenhouse.io/acme/jobs/4470724009";
const BODY = "Senior Backend Engineer. ".repeat(40); // > MIN_JD_CHARS

// A fake execFile keyed on which core script was asked for.
const fakeExec = (handlers) => async (_node, args) => {
  const script = args[0].split("/").pop();
  const h = handlers[script];
  if (!h) throw new Error("not found");
  return h(args);
};

test("only http(s) URLs are fetched", async () => {
  assert.equal(isHttpUrl("https://x.com/a"), true);
  assert.equal(isHttpUrl("file:///etc/passwd"), false);
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(await prefetchJdText("file:///etc/passwd", "/root", { exec: fakeExec({}) }), null);
  assert.equal(await prefetchJdText("pasted job text, not a url", "/root", { exec: fakeExec({}) }), null);
});

test("uses the ATS API text when it answers with a real body", async () => {
  const exec = fakeExec({ "fetch-jd.mjs": () => ({ stdout: BODY }) });
  const got = await prefetchJdText(URL_, "/root", { exec });
  assert.equal(got.via, "ats-api");
  assert.ok(got.text.length >= MIN_JD_CHARS);
});

test("falls back to the rendered page when the ATS API misses", async () => {
  const exec = fakeExec({
    "browser-extract.mjs": () => ({ stdout: JSON.stringify({ url: URL_, title: "Senior Backend Engineer", text: BODY }) }),
  });
  const got = await prefetchJdText(URL_, "/root", { exec });
  assert.equal(got.via, "browser");
  assert.ok(got.text.startsWith("Senior Backend Engineer"));
});

test("a thin page (consent wall, unrendered shell) is not a posting", async () => {
  const exec = fakeExec({
    "fetch-jd.mjs": () => ({ stdout: "Loading…" }),
    "browser-extract.mjs": () => ({ stdout: JSON.stringify({ url: URL_, title: "x", text: "Accept cookies" }) }),
  });
  assert.equal(await prefetchJdText(URL_, "/root", { exec }), null);
});

test("a redirect to the generic careers list is not this posting", async () => {
  const exec = fakeExec({
    "browser-extract.mjs": () => ({ stdout: JSON.stringify({ url: "https://acme.com/careers/jobs/", title: "Careers", text: BODY }) }),
  });
  assert.equal(await prefetchJdText(URL_, "/root", { exec }), null);
});

test("landedOnSamePosting keeps the job id across ATS host redirects", () => {
  assert.equal(landedOnSamePosting(URL_, "https://job-boards.greenhouse.io/acme/jobs/4470724009"), true);
  assert.equal(landedOnSamePosting(URL_, "https://acme.com/careers/jobs/"), false);
  assert.equal(landedOnSamePosting("https://acme.com/careers?gh_jid=77", "https://acme.com/careers?gh_jid=77"), true);
  assert.equal(landedOnSamePosting("not a url", "https://acme.com"), false);
});

test("a failing child process is a miss, never a throw", async () => {
  const exec = async () => {
    throw new Error("boom");
  };
  assert.equal(await prefetchJdText(URL_, "/root", { exec }), null);
});

// --- closed postings ------------------------------------------------------------

test("a Workday posting that no longer takes applications is reported closed", async () => {
  const text = `Applications closed (canApply: false)\nPosted: 2026-08-01\n\n${BODY}`;
  const exec = fakeExec({ "browser-extract.mjs": () => ({ stdout: JSON.stringify({ url: URL_, title: "", text }) }) });
  const got = await prefetchJdText(URL_, "/root", { exec, classify: null });
  assert.equal(got.closed, "Applications closed (canApply: false)");
});

test("the core classifier's explicit closure verdicts count; its guesses don't", async () => {
  const exec = fakeExec({ "fetch-jd.mjs": () => ({ stdout: BODY }) });
  const closed = await prefetchJdText(URL_, "/root", { exec, classify: () => ({ result: "expired", code: "expired_body", reason: "pattern matched: no longer accepting" }) });
  assert.equal(closed.closed, "pattern matched: no longer accepting");
  const deadline = await prefetchJdText(URL_, "/root", { exec, classify: () => ({ result: "expired", code: "deadline_passed", reason: "application deadline passed: 2026-01-01" }) });
  assert.match(deadline.closed, /deadline passed/);
  for (const code of ["no_apply_control", "insufficient_content", "listing_page", "expired_body_soft"]) {
    const got = await prefetchJdText(URL_, "/root", { exec, classify: () => ({ result: "expired", code, reason: code }) });
    assert.equal(got.closed, null, code);
  }
});

test("a live posting is not closed, and a broken classifier never blocks one", async () => {
  const exec = fakeExec({ "fetch-jd.mjs": () => ({ stdout: BODY }) });
  assert.equal((await prefetchJdText(URL_, "/root", { exec, classify: () => ({ code: "apply_control_visible" }) })).closed, null);
  assert.equal((await prefetchJdText(URL_, "/root", { exec, classify: () => { throw new Error("boom"); } })).closed, null);
});

test("the real core classifier reads an explicit closed banner in a full posting", async () => {
  const root = new URL("../../..", import.meta.url).pathname;
  const text = `${BODY}\n\nThis job is no longer accepting applications.\n`;
  const exec = fakeExec({ "fetch-jd.mjs": () => ({ stdout: text }) });
  const got = await prefetchJdText(URL_, root, { exec });
  assert.ok(got.closed, "expected the core classifier to see the closed banner");
  const live = await prefetchJdText(URL_, root, { exec: fakeExec({ "fetch-jd.mjs": () => ({ stdout: BODY }) }) });
  assert.equal(live.closed, null);
});

// --- private addresses ----------------------------------------------------------

test("a link that resolves to a private address is refused before anything fetches it", async () => {
  let fetched = false;
  const exec = fakeExec({ "fetch-jd.mjs": () => { fetched = true; return { stdout: BODY }; } });
  const guard = async () => { throw new Error("Access denied: Egress guard blocked private target IP 169.254.169.254"); };
  const got = await prefetchJdText("https://metadata.attacker.example/latest", "/root", { exec, guard, classify: null });
  assert.equal(got.via, "blocked");
  assert.match(got.blocked, /169\.254\.169\.254/);
  assert.equal(fetched, false);
});

test("a DNS hiccup isn't mistaken for a private address", async () => {
  const exec = fakeExec({ "fetch-jd.mjs": () => ({ stdout: BODY }) });
  const guard = async () => { throw new Error("getaddrinfo EAI_AGAIN boards.greenhouse.io"); };
  const got = await prefetchJdText(URL_, "/root", { exec, guard, classify: null });
  assert.equal(got.via, "ats-api");
});

test("the real core guard refuses loopback and metadata addresses", async () => {
  const root = new URL("../../..", import.meta.url).pathname;
  const exec = fakeExec({ "fetch-jd.mjs": () => ({ stdout: BODY }) });
  for (const url of ["http://127.0.0.1:3300/api/admin/users", "http://169.254.169.254/latest/meta-data/", "http://localhost/"]) {
    const got = await prefetchJdText(url, root, { exec, classify: null });
    assert.equal(got?.via, "blocked", url);
  }
});
