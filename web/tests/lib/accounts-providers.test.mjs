// Evaluation-model providers and the provider-eval runner's pure helpers.
// Run: node --test tests/lib/accounts-providers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccountsDb } from "../../src/lib/accounts/db.mjs";
import { createUser } from "../../src/lib/accounts/users.mjs";
import {
  listModels,
  normaliseModels,
  testModel,
  providerChoices,
  providerForRun,
  providerInfo,
  resolveProvider,
  saveProviderSetting,
  savedKeyFor,
  updateProviderModel,
} from "../../src/lib/accounts/ai-providers.mjs";
import { ensureEnvelope, fetchPostingText, isPrivateAddress, readContext } from "../../scripts/provider-eval.mjs";

const ENV = { CANDOR_ENCRYPTION_KEY: "k".repeat(40) };

test("users get the preset providers; only the admin gets a custom endpoint, and only over https", () => {
  assert.ok(!providerChoices(false).some((c) => c.id === "custom"));
  assert.ok(providerChoices(true).some((c) => c.id === "custom"));
  assert.equal(resolveProvider({ provider: "openrouter", isAdmin: false }).baseUrl, "https://openrouter.ai/api/v1");
  assert.equal(resolveProvider({ provider: "custom", baseUrl: "https://x.example/v1", isAdmin: false }).ok, false);
  assert.equal(resolveProvider({ provider: "custom", baseUrl: "http://x.example/v1", isAdmin: true }).ok, false);
  assert.equal(resolveProvider({ provider: "custom", baseUrl: "https://x.example/v1/", isAdmin: true }).baseUrl, "https://x.example/v1");
  assert.equal(resolveProvider({ provider: "nope", isAdmin: true }).ok, false);
});

test("OpenRouter free models are detected and listed first; non-chat models are dropped", () => {
  const models = normaliseModels("openrouter", {
    data: [
      { id: "openai/gpt-x", pricing: { prompt: "0.000002", completion: "0.000008" } },
      { id: "nvidia/nemotron-3-ultra:free", pricing: { prompt: "0", completion: "0" } },
      { id: "acme/zero-priced", pricing: { prompt: "0", completion: "0" } },
      { id: "text-embedding-3-small" },
    ],
  });
  assert.deepEqual(models.map((m) => [m.id, m.free]), [
    ["acme/zero-priced", true],
    ["nvidia/nemotron-3-ultra:free", true],
    ["openai/gpt-x", false],
  ]);
});

test("listing models doubles as a key check", async () => {
  const ok = await listModels({ provider: "groq", baseUrl: "https://api.groq.com/openai/v1", key: "gsk_test_123456", fetchImpl: async (url, init) => {
    assert.equal(url, "https://api.groq.com/openai/v1/models");
    assert.equal(init.headers.Authorization, "Bearer gsk_test_123456");
    return new Response(JSON.stringify({ data: [{ id: "llama-x" }] }), { status: 200 });
  } });
  assert.deepEqual(ok, { ok: true, models: [{ id: "llama-x", name: "llama-x", free: false, context: null }] });
  const bad = await listModels({ provider: "groq", baseUrl: "https://x", key: "k".repeat(10), fetchImpl: async () => new Response("no", { status: 401 }) });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /rejected/);
});

test("provider settings are stored encrypted and never returned by providerInfo", () => {
  const db = openAccountsDb(":memory:");
  const user = createUser(db, { email: "a@example.com", name: "A", password: "correct horse battery" });
  saveProviderSetting(db, user.id, { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "m:free", key: "sk-or-v1-secretvalue1234" }, ENV);
  const raw = db.prepare("SELECT encrypted_key FROM provider_settings WHERE user_id = ?").get(user.id);
  assert.ok(!raw.encrypted_key.includes("secretvalue"));
  const info = providerInfo(db, user.id);
  assert.equal(info.keyHint, "…1234");
  assert.equal(JSON.stringify(info).includes("secretvalue"), false);
  assert.equal(providerForRun(db, user.id, ENV).key, "sk-or-v1-secretvalue1234");
  assert.equal(savedKeyFor(db, user.id, "openrouter", "https://openrouter.ai/api/v1", ENV), "sk-or-v1-secretvalue1234");
  assert.equal(savedKeyFor(db, user.id, "groq", "https://api.groq.com/openai/v1", ENV), null, "a key is only reused for its own provider");
  updateProviderModel(db, user.id, "other:free");
  assert.equal(providerInfo(db, user.id).model, "other:free");
});

test("the runner adds the report markers a model forgot, and leaves good output alone", () => {
  const report = "Some preamble\n# Evaluation: Acme — Engineer\n\n## Machine Summary\n```yaml\ncompany: Acme\nrole: Engineer\nscore: 4.1\n```\n";
  const wrapped = ensureEnvelope(report);
  assert.equal(wrapped.added, true);
  assert.match(wrapped.text, /^<<report-md>>\n# Evaluation: Acme/m);
  assert.match(wrapped.text, /^<<\/report-md>>$/m);
  const already = `<<report-md>>\n# Evaluation: X — Y\n<</report-md>>`;
  assert.deepEqual(ensureEnvelope(already), { text: already, added: false });
  assert.equal(ensureEnvelope("I couldn't read the posting.").added, false);
});

test("the runner reads only the evaluation's context files, from the user's own root", () => {
  const root = mkdtempSync(join(tmpdir(), "cv-provider-"));
  mkdirSync(join(root, "modes"));
  writeFileSync(join(root, "cv.md"), "# My CV");
  writeFileSync(join(root, "modes", "oferta.md"), "rules");
  writeFileSync(join(root, "secret.txt"), "nope");
  const files = readContext(root, "modes/oferta.md");
  assert.deepEqual(files.map((f) => f.path), ["modes/oferta.md", "cv.md"]);
});

test("posting fetches refuse private and internal addresses", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  assert.equal(isPrivateAddress("93.184.216.34"), false);
  let fetched = false;
  const text = await fetchPostingText("https://internal.example/job", {
    resolve: async () => ({ address: "10.0.0.5" }),
    fetchImpl: async () => {
      fetched = true;
      return new Response("x");
    },
  });
  assert.equal(text, null);
  assert.equal(fetched, false);
  assert.equal(await fetchPostingText("file:///etc/passwd"), null);
});

test("models that can't write text are dropped", () => {
  const models = normaliseModels("openrouter", {
    data: [
      { id: "google/lyria-3-pro-preview", architecture: { output_modalities: ["audio"] } },
      { id: "acme/painter", architecture: { output_modalities: ["image"] } },
      { id: "acme/writer:free", architecture: { output_modalities: ["text"] }, pricing: { prompt: "0", completion: "0" } },
    ],
  });
  assert.deepEqual(models.map((m) => m.id), ["acme/writer:free"]);
});

test("saving tests the key and model with a tiny request", async () => {
  const reply = (status) => async (url, init) => {
    assert.equal(url, "https://p.example/v1/chat/completions");
    assert.equal(JSON.parse(init.body).max_tokens, 5);
    return new Response("{}", { status });
  };
  assert.deepEqual(await testModel({ baseUrl: "https://p.example/v1", key: "k".repeat(10), model: "m", fetchImpl: reply(200) }), { ok: true });
  assert.match((await testModel({ baseUrl: "https://p.example/v1", key: "k".repeat(10), model: "m", fetchImpl: reply(401) })).error, /rejected/);
  assert.match((await testModel({ baseUrl: "https://p.example/v1", key: "k".repeat(10), model: "m", fetchImpl: reply(404) })).error, /isn't available/);
  const limited = await testModel({ baseUrl: "https://p.example/v1", key: "k".repeat(10), model: "m", fetchImpl: reply(429) });
  assert.equal(limited.ok, true, "a rate-limit reply still proves the key");
});
