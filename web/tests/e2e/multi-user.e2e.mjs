// End-to-end check of the multi-user ("SaaS") journey against the real built
// server: sign up → confirm the email → first run → setup check → the pages a
// regular user lands on, and two users kept apart. Everything goes through
// HTTP, the way a browser would, with a throwaway accounts database and
// workspaces folder; no email is sent (the server logs the links, which is
// where this test reads them).
//
// Needs a production build first:  npm run build && npm run test:e2e
// (BUILD_DIST=<dir> on both commands to build somewhere other than .next.)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const work = mkdtempSync(join(tmpdir(), "candor-e2e-"));
let server;
let base;
let output = "";

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function waitFor(check, what, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      /* not yet */
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n--- server output ---\n${output.slice(-4000)}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** A browser-like client with its own cookie jar and client address. */
function client(ip) {
  const jar = new Map();
  async function request(path, { method = "GET", body } = {}) {
    const headers = { Origin: base, "Sec-Fetch-Site": "same-origin", "X-Forwarded-For": ip };
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return res;
  }
  return { request, json: async (path, opts) => { const r = await request(path, opts); return { status: r.status, body: await r.json().catch(() => null) }; } };
}

/** The confirmation link the server logged for `email` (no mailer configured). */
function linkFor(email) {
  const re = new RegExp(`for ${email.replace(/[.@]/g, "\\$&")} was NOT emailed\\. Link:\\s+(\\S+)`, "g");
  const all = [...output.matchAll(re)];
  return all.length ? all[all.length - 1][1] : null;
}

async function signUpAndConfirm(c, { name, email, password }) {
  const signup = await c.json("/api/account/signup", { method: "POST", body: { name, email, password } });
  assert.equal(signup.status, 200, JSON.stringify(signup.body));
  await waitFor(() => linkFor(email), `the confirmation link for ${email}`);
  const token = new URL(linkFor(email)).searchParams.get("token");
  const verify = await c.json("/api/account/verify", { method: "POST", body: { token, password } });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
}

before(async () => {
  const port = await freePort();
  base = `http://localhost:${port}`;
  server = spawn(process.execPath, ["server.mjs", "start", "-p", String(port)], {
    cwd: WEB,
    env: {
      ...process.env,
      CANDOR_MULTI_USER: "1",
      CANDOR_SESSION_SECRET: randomBytes(32).toString("hex"),
      CANDOR_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      CANDOR_ADMIN_EMAIL: "admin@e2e.test",
      CANDOR_PUBLIC_URL: base,
      CANDOR_ACCOUNTS_DB: join(work, "accounts.db"),
      CANDOR_WORKSPACES_DIR: join(work, "workspaces"),
      // Runs as the developer, not root: no per-user Linux accounts.
      CANDOR_ISOLATE_RUNS: "0",
      // The confirmation links are read from the log below; a real host only logs the admin's.
      CANDOR_LOG_EMAIL_LINKS: "1",
      CANDOR_BREVO_API_KEY: "",
      CANDOR_RESEND_API_KEY: "",
      CANDOR_SMTP_USER: "",
      CANDOR_SMTP_PASS: "",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    // Its own process group: server.mjs starts next as a child, and both must stop.
    detached: true,
  });
  server.stdout.on("data", (d) => (output += d));
  server.stderr.on("data", (d) => (output += d));
  await waitFor(async () => (await fetch(`${base}/api/health`)).ok, "the server to start", 90_000);
});

after(() => {
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
  }
  server?.stdout.destroy();
  server?.stderr.destroy();
  rmSync(work, { recursive: true, force: true });
});

test("public pages, the site icon and readiness answer signed out", async () => {
  const anon = client("10.0.0.1");
  assert.equal((await anon.request("/welcome")).status, 200);
  assert.equal((await anon.request("/sign-up")).status, 200);
  assert.equal((await anon.request("/icon.svg")).status, 200, "the icon must not redirect to sign-in");
  const ready = await anon.json("/api/ready");
  assert.equal(ready.status, 200);
  assert.deepEqual(ready.body, { ready: true, data: true, accounts: true });
  const gated = await anon.request("/pipeline");
  assert.equal(gated.status, 307);
  assert.match(gated.headers.get("location"), /\/sign-in/);
});

test("a new user can sign up, confirm, and is set up for their own workspace", async () => {
  const alice = client("10.0.0.2");
  await signUpAndConfirm(alice, { name: "Alice", email: "alice@e2e.test", password: "alice-password-1" });

  const me = await alice.json("/api/account/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, "alice@e2e.test");
  assert.equal(me.body.user.role, "user");

  // Setup check: reachable for a regular user, and scan targets aren't one of their steps.
  const doctor = await alice.json("/api/doctor");
  assert.equal(doctor.status, 200, "the setup check must not be admin-only");
  assert.equal(doctor.body.available, true);
  assert.ok(doctor.body.missing.includes("cv.md"));
  assert.ok(!doctor.body.required.includes("portals.yml"), "a user can't create portals.yml, so it can't be required");

  // First run: home is the CV upload, with account wording.
  const home = await (await alice.request("/")).text();
  assert.match(home, /your private workspace/);
  assert.doesNotMatch(home, /No account\./);

  // Save a CV; home becomes the dashboard with the evaluate box and no Explore link.
  const save = await alice.json("/api/cv", { method: "POST", body: { content: "# CV -- Alice Example\n\nData engineer.\n" } });
  assert.equal(save.status, 200, JSON.stringify(save.body));
  const after = await (await alice.request("/")).text();
  assert.match(after, /Paste a job URL to evaluate/, "the evaluate box must be on the user's home");
  assert.doesNotMatch(after, /href="\/explore/, "a regular user must not be linked to Explore");

  // Admin-only pages send a regular user home, and their APIs refuse.
  const explore = await alice.request("/explore");
  assert.equal(explore.status, 307);
  assert.equal(new URL(explore.headers.get("location"), base).pathname, "/");
  assert.equal((await alice.request("/api/admin/users")).status, 403);
});

test("two users never see each other's data", async () => {
  const bob = client("10.0.0.3");
  await signUpAndConfirm(bob, { name: "Bob", email: "bob@e2e.test", password: "bob-password-12" });
  const bobCv = await bob.json("/api/cv");
  assert.equal(bobCv.body.exists, false, "Bob starts with no CV, not Alice's");
  await bob.json("/api/cv", { method: "POST", body: { content: "# CV -- Bob Example\n" } });

  const alice = client("10.0.0.4");
  const login = await alice.json("/api/account/login", { method: "POST", body: { email: "alice@e2e.test", password: "alice-password-1" } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const aliceCv = await alice.json("/api/cv");
  assert.match(aliceCv.body.content, /Alice Example/);
  assert.doesNotMatch(aliceCv.body.content, /Bob/);
});

test("registering someone else's address first doesn't capture the account", async () => {
  const mallory = client("10.0.0.5");
  const owner = client("10.0.0.6");
  assert.equal((await mallory.json("/api/account/signup", { method: "POST", body: { name: "M", email: "carol@e2e.test", password: "mallory-password" } })).status, 200);
  await waitFor(() => linkFor("carol@e2e.test"), "Mallory's link");
  const malloryLink = linkFor("carol@e2e.test");
  // Carol signs up herself; she then opens whichever email she sees (here: the one Mallory triggered).
  assert.equal((await owner.json("/api/account/signup", { method: "POST", body: { name: "Carol", email: "carol@e2e.test", password: "carol-password-1" } })).status, 200);
  const token = new URL(malloryLink).searchParams.get("token");
  assert.equal((await owner.json("/api/account/verify", { method: "POST", body: { token, password: "carol-password-1" } })).status, 200);
  assert.equal((await mallory.json("/api/account/login", { method: "POST", body: { email: "carol@e2e.test", password: "mallory-password" } })).status, 401);
});

test("a user can change their password, export their data and delete the account", async () => {
  const dana = client("10.0.0.7");
  await signUpAndConfirm(dana, { name: "Dana", email: "dana@e2e.test", password: "dana-password-1" });
  await dana.json("/api/cv", { method: "POST", body: { content: "# CV -- Dana Example\n" } });

  // Change password: the old one stops working, this session stays signed in.
  assert.equal((await dana.json("/api/account/password", { method: "POST", body: { current: "wrong-password-0", password: "dana-password-2" } })).status, 403);
  assert.equal((await dana.json("/api/account/password", { method: "POST", body: { current: "dana-password-1", password: "dana-password-2" } })).status, 200);
  assert.equal((await dana.json("/api/account/me")).body.user.email, "dana@e2e.test");
  const other = client("10.0.0.8");
  assert.equal((await other.json("/api/account/login", { method: "POST", body: { email: "dana@e2e.test", password: "dana-password-1" } })).status, 401);

  // Export: the account and the CV, no secrets.
  const exp = await dana.request("/api/account/export");
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get("content-disposition"), /attachment; filename="candor-export-/);
  const data = await exp.json();
  assert.equal(data.account.email, "dana@e2e.test");
  assert.ok(data.files.some((f) => f.path === "cv.md" && /Dana Example/.test(f.content)));
  assert.doesNotMatch(JSON.stringify(data), /password_hash|scrypt/);

  // Delete: needs the password; afterwards the account and its sign-in are gone.
  assert.equal((await dana.json("/api/account/delete", { method: "POST", body: { password: "dana-password-1" } })).status, 403);
  assert.equal((await dana.json("/api/account/delete", { method: "POST", body: { password: "dana-password-2" } })).status, 200);
  assert.equal((await dana.request("/pipeline")).status, 307, "the session ended");
  assert.equal((await other.json("/api/account/login", { method: "POST", body: { email: "dana@e2e.test", password: "dana-password-2" } })).status, 401);
});

test("signing out everywhere ends sessions on other devices", async () => {
  const eve = client("10.0.0.9");
  await signUpAndConfirm(eve, { name: "Eve", email: "eve@e2e.test", password: "eve-password-12" });
  const laptop = client("10.0.0.10");
  assert.equal((await laptop.json("/api/account/login", { method: "POST", body: { email: "eve@e2e.test", password: "eve-password-12" } })).status, 200);
  assert.equal((await laptop.json("/api/account/me")).body.user?.email, "eve@e2e.test");
  assert.equal((await eve.json("/api/account/sessions", { method: "DELETE" })).status, 200);
  assert.equal((await laptop.json("/api/account/me")).body.user, null, "the other device is signed out");
});

test("a user can set their profile without the assistant, and setup moves on", async () => {
  const fay = client("10.0.0.11");
  await signUpAndConfirm(fay, { name: "Fay", email: "fay@e2e.test", password: "fay-password-123" });
  assert.ok((await fay.json("/api/doctor")).body.missing.includes("config/profile.yml"));
  const empty = await fay.json("/api/profile");
  assert.equal(empty.status, 200);
  assert.equal(empty.body.exists, false);

  const saved = await fay.json("/api/profile", {
    method: "POST",
    body: { name: "Fay Example", roles: ["Data Engineer"], compMin: 60000, compMax: 90000, currency: "EUR", remote: "Remote", authorizedIn: ["Germany"], needsSponsorship: false, dealbreakers: ["No on-site roles"] },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const read = (await fay.json("/api/profile")).body;
  assert.deepEqual([read.name, read.roles, read.compMin, read.compMax, read.authorizedIn, read.dealbreakers], ["Fay Example", ["Data Engineer"], 60000, 90000, ["Germany"], ["No on-site roles"]]);
  assert.ok(!(await fay.json("/api/doctor")).body.missing.includes("config/profile.yml"), "setup no longer asks for a profile");
  assert.equal((await fay.request("/cv")).status, 200);
});

test("the inbox marks postings that disappeared from their own board", async () => {
  const gus = client("10.0.0.12");
  await signUpAndConfirm(gus, { name: "Gus", email: "gus@e2e.test", password: "gus-password-123" });
  const id = (await gus.json("/api/account/me")).body.user.id;
  const data = join(work, "workspaces", id, "data");
  mkdirSync(data, { recursive: true });
  const live = "https://boards.greenhouse.io/acme/jobs/1";
  const gone = "https://boards.greenhouse.io/acme/jobs/2";
  writeFileSync(join(data, "pipeline.md"), `# Pipeline\n\n## Pendientes\n\n- [ ] ${live} | Acme | Data Engineer\n- [ ] ${gone} | Acme | ML Engineer\n`);
  writeFileSync(join(data, "posting-status.json"), JSON.stringify({ version: 1, postings: {
    [live]: { board: "greenhouse:Acme", firstSeen: "2026-11-01", lastSeen: "2026-11-05", misses: 0 },
    [gone]: { board: "greenhouse:Acme", firstSeen: "2026-11-01", lastSeen: "2026-11-02", misses: 2 },
  } }));
  const inbox = (await gus.json("/api/pipeline")).body.inbox;
  const byUrl = Object.fromEntries(inbox.map((j) => [j.url, j.presence ?? "open"]));
  assert.equal(byUrl[live], "open");
  assert.equal(byUrl[gone], "likely-closed");
});
