// Multi-user AI runs: environment scrubbing, pricing and the metering proxy.
// Run: node --test tests/lib/accounts-ai.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { tenantEnv } from "../../src/lib/accounts/ai-runtime.mjs";
import { costOf, pricesFor } from "../../src/lib/accounts/pricing.mjs";
import { createStreamMeter, endRun, ensureMeteringProxy, registerRun } from "../../src/lib/accounts/metering-proxy.mjs";
import { apiKeyProblem, decryptSecret, encryptSecret } from "../../src/lib/accounts/keys.mjs";
import { sendViaHttp } from "../../src/lib/accounts/mailer.mjs";

const SERVER_ENV = {
  PATH: "/usr/bin",
  LANG: "en_US.UTF-8",
  CANDOR_SESSION_SECRET: "s".repeat(40),
  CANDOR_ENCRYPTION_KEY: "e".repeat(40),
  CANDOR_DATA_PAT: "ghp_secret",
  CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat-owner",
  CANDOR_COMPANY_ANTHROPIC_API_KEY: "sk-ant-api-company",
  GEMINI_API_KEY: "g",
  CAREER_OPS_ROOT: "/app",
};

test("a user's agent environment carries none of the server's secrets", () => {
  const env = tenantEnv({
    root: "/app/workspaces/u1",
    runEnv: { ANTHROPIC_API_KEY: "sk-ant-api-user" },
    callerEnv: { ...SERVER_ENV, CAREER_OPS_TRACKER_LOCK_TIMEOUT_MS: "5000", SNEAKY_TOKEN: "x" },
    serverEnv: SERVER_ENV,
  });
  for (const name of ["CANDOR_SESSION_SECRET", "CANDOR_ENCRYPTION_KEY", "CANDOR_DATA_PAT", "CLAUDE_CODE_OAUTH_TOKEN", "CANDOR_COMPANY_ANTHROPIC_API_KEY", "GEMINI_API_KEY", "SNEAKY_TOKEN"]) {
    assert.equal(env[name], undefined, name);
  }
  assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-api-user");
  assert.equal(env.CAREER_OPS_ROOT, "/app/workspaces/u1");
  assert.equal(env.HOME, "/app/workspaces/u1/.home");
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.CAREER_OPS_TRACKER_LOCK_TIMEOUT_MS, "5000", "a non-secret setting the route added is kept");
});

test("API keys are encrypted at rest and validated by shape", () => {
  const env = { CANDOR_ENCRYPTION_KEY: "k".repeat(40) };
  const stored = encryptSecret("sk-ant-api03-abcdefghijklmnopqrstuvwxyz", env);
  assert.ok(!stored.includes("sk-ant"));
  assert.equal(decryptSecret(stored, env), "sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
  assert.throws(() => decryptSecret(stored, { CANDOR_ENCRYPTION_KEY: "z".repeat(40) }));
  assert.equal(apiKeyProblem("sk-ant-api03-abcdefghijklmnopqrstuvwxyz"), null);
  assert.match(apiKeyProblem("sk-ant-oat01-abcdefghijklmnopqrstuvwxyz"), /subscription token/);
  assert.ok(apiKeyProblem("hello"));
});

test("pricing: known models, dated ids, cache fields, unknown models at the highest price", () => {
  assert.equal(pricesFor("claude-sonnet-5-5").input, 2);
  assert.equal(pricesFor("claude-sonnet-5-5-20260101").input, 2);
  assert.equal(pricesFor("something-new").input, 10);
  const cost = costOf("claude-opus-5-5", {
    input_tokens: 1_000_000,
    output_tokens: 1_000_000,
    cache_read_input_tokens: 1_000_000,
    cache_creation_input_tokens: 1_000_000,
  });
  // 4 + 20 + 0.20 + 4*1.25
  assert.equal(Number(cost.toFixed(4)), 29.2);
});

test("the stream meter keeps the final usage from message_start and message_delta", () => {
  const meter = createStreamMeter();
  meter.push('event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-5-5","usage":{"input_tokens":100,"output_tokens":1}}}\n\n');
  meter.push('event: message_delta\ndata: {"type":"message_delta","usage":{"output_t');
  meter.push('okens":250}}\n\n');
  assert.deepEqual(meter.result(), { model: "claude-sonnet-5-5", usage: { input_tokens: 100, output_tokens: 250 } });
});

test("the metering proxy swaps in the company key, meters usage and stops at the cap", async () => {
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, key: init.headers["x-api-key"], auth: init.headers.authorization });
    const body = JSON.stringify({ model: "claude-sonnet-5-5", usage: { input_tokens: 500_000, output_tokens: 100_000 } });
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
  const { port } = await ensureMeteringProxy({ companyKey: "sk-ant-api-company", fetchImpl: fakeFetch });
  const recorded = [];
  // $2 cap; each call costs 0.5*2 + 0.1*10 = $2.00
  const token = registerRun({ userId: "u1", capUsd: 2, spentUsd: 0, onUsage: (u) => recorded.push(u.costUsd) });
  const call = (path = "/v1/messages", key = token) =>
    fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "x-api-key": key, "content-type": "application/json" }, body: "{}" });

  const first = await call();
  assert.equal(first.status, 200);
  await first.text();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(seen[0].key, "sk-ant-api-company");
  assert.equal(seen[0].url, "https://api.anthropic.com/v1/messages");
  assert.deepEqual(recorded.map((c) => Number(c.toFixed(2))), [2]);

  const second = await call();
  assert.equal(second.status, 403, "cap reached");
  assert.match(await second.text(), /allowance reached/);

  assert.equal((await call("/v1/messages", "cvrun-wrong")).status, 401, "unknown token");
  assert.equal((await call("/v1/files")).status, 403, "endpoint outside the allow list");

  endRun(token);
  assert.equal((await call()).status, 401, "token ends with the run");
  assert.equal(seen.length, 1, "refused calls never reach Anthropic");

  // A user's own key: the agent holds only a run token; the proxy sends the real key, with no cap.
  const own = registerRun({ userId: "u2", capUsd: Infinity, spentUsd: 0, upstreamKey: "sk-ant-api-users-own" });
  for (let i = 0; i < 2; i++) {
    const r = await call("/v1/messages", own);
    assert.equal(r.status, 200, "an own-key run has no allowance cap");
    await r.text();
  }
  assert.equal(seen[1].key, "sk-ant-api-users-own");
  assert.equal(seen[2].key, "sk-ant-api-users-own");
  endRun(own);
});

test("account emails can go through Brevo or Resend's HTTP API (Render's free plan blocks SMTP)", async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return new Response("{}", { status: 201 });
  };
  const mail = { to: "user@example.com", subject: "Confirm", text: "t", html: "<p>t</p>" };
  await sendViaHttp({ kind: "brevo", key: "xkeysib-1", from: "me@gmail.com" }, mail, fake);
  await sendViaHttp({ kind: "resend", key: "re_1", from: "me@example.com" }, mail, fake);
  assert.equal(calls[0].url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(calls[0].headers["api-key"], "xkeysib-1");
  assert.deepEqual(calls[0].body.to, [{ email: "user@example.com" }]);
  assert.equal(calls[0].body.sender.email, "me@gmail.com");
  assert.equal(calls[1].url, "https://api.resend.com/emails");
  assert.equal(calls[1].headers.Authorization, "Bearer re_1");
  await assert.rejects(
    sendViaHttp({ kind: "brevo", key: "bad", from: "me@gmail.com" }, mail, async () => new Response("unauthorized", { status: 401 })),
    /brevo refused the email \(status 401\)/,
  );
});

// --- the server's user-run slot -------------------------------------------------

test("a run slot is given back when the route stops before a run starts", async () => {
  const { activeRunCount, claimRunSlot } = await import("../../src/lib/accounts/ai-runtime.mjs");
  const env = { CANDOR_MAX_CONCURRENT_USER_RUNS: "1" };
  const before = activeRunCount();
  let released = 0;
  const first = claimRunSlot({ env, onRelease: () => released++ });
  assert.ok(first);
  assert.equal(claimRunSlot({ env }), null, "one slot: a second run waits");
  first.abandon(); // e.g. the posting turned out to be closed
  assert.equal(activeRunCount(), before);
  assert.equal(released, 1);
  first.abandon();
  first.release();
  assert.equal(released, 1, "released once only");
  const again = claimRunSlot({ env });
  assert.ok(again, "the next user can start right away");
  again.release();
});

test("a started run keeps its slot until it ends; a spawn that threw doesn't leak it", async () => {
  const { activeRunCount, claimRunSlot } = await import("../../src/lib/accounts/ai-runtime.mjs");
  const env = { CANDOR_MAX_CONCURRENT_USER_RUNS: "1" };
  const before = activeRunCount();
  const running = claimRunSlot({ env });
  running.spawned = true;
  running.childAttached = true; // a process exists: it frees the slot when it closes
  running.abandon();
  assert.equal(activeRunCount(), before + 1, "abandon must not free a live run's slot");
  running.release();

  // Claimed and marked spawned, but the spawn threw: no process will ever free it.
  const threw = claimRunSlot({ env, graceMs: 20 });
  threw.spawned = true;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(activeRunCount(), before, "the grace timer frees a slot with no process");
});

test("scripts run for a user get the server's settings but none of its secrets", async () => {
  const { withoutSecrets } = await import("../../src/lib/accounts/secret-env.mjs");
  const env = withoutSecrets({
    PATH: "/bin",
    PLAYWRIGHT_BROWSERS_PATH: "/ms-playwright",
    NODE_ENV: "production",
    CAREER_OPS_WEB_ALLOWED_HOSTS: "x.onrender.com",
    CANDOR_SESSION_SECRET: "s",
    CANDOR_ENCRYPTION_KEY: "k",
    CANDOR_DATA_PAT: "p",
    CLAUDE_CODE_OAUTH_TOKEN: "t",
    CANDOR_BREVO_API_KEY: "b",
  });
  assert.deepEqual(Object.keys(env).sort(), ["CAREER_OPS_WEB_ALLOWED_HOSTS", "NODE_ENV", "PATH", "PLAYWRIGHT_BROWSERS_PATH"]);
  const { isSecretName } = await import("../../src/lib/accounts/secret-env.mjs");
  for (const name of ["CAREER_OPS_DASHBOARD_PASSWORD_HASH", "CAREER_OPS_DASHBOARD_SESSION_SECRET", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GITHUB_TOKEN", "CANDOR_SMTP_PASS", "ROLESCORE_SMTP_PASS"]) {
    assert.equal(isSecretName(name), true, name);
  }
});

test("only an administrator's own confirmation or reset link is written to the log in full", async () => {
  const { loggableLink } = await import("../../src/lib/accounts/mailer.mjs");
  const env = { CANDOR_ADMIN_EMAIL: "owner@example.com" };
  const link = "https://x.test/reset-password?token=abcdefghijklmnopqrstuvwxyz";
  assert.equal(loggableLink("Owner@Example.com", link, env), link, "the owner can always get back in from the log");
  const user = loggableLink("user@example.com", link, env);
  assert.match(user, /token=abcdef…\(redacted\)/);
  assert.doesNotMatch(user, /ghijklmnop/);
});
