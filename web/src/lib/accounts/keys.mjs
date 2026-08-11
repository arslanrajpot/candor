// Users' own Anthropic API keys, encrypted at rest with AES-256-GCM under
// CANDOR_ENCRYPTION_KEY. Same construction as RoleScore's crypto.mjs, with its
// own key so the two products' secrets stay independent.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function encryptionKey(env = process.env) {
  const secret = String(env.CANDOR_ENCRYPTION_KEY ?? "").trim();
  if (secret.length < 32) {
    throw new Error("CANDOR_ENCRYPTION_KEY must be set to at least 32 characters (openssl rand -base64 32)");
  }
  return createHash("sha256").update(secret).digest();
}

export function encryptSecret(plaintext, env = process.env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(env), iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  return [iv, enc, cipher.getAuthTag()].map((b) => b.toString("base64url")).join(".");
}

export function decryptSecret(stored, env = process.env) {
  const [iv, enc, tag] = String(stored).split(".");
  if (!iv || !enc || !tag) throw new Error("malformed encrypted value");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(env), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(enc, "base64url")), decipher.final()]).toString("utf8");
}

const ANTHROPIC_KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,200}$/;

/** Returns an error message, or null when the string looks like an Anthropic API key. */
export function apiKeyProblem(key) {
  const k = String(key ?? "").trim();
  if (!k) return "Paste your Anthropic API key.";
  if (k.startsWith("sk-ant-oat")) {
    return "That's a Claude subscription token. Candor needs an API key from console.anthropic.com (it starts with sk-ant-api).";
  }
  if (!ANTHROPIC_KEY_RE.test(k)) return "That doesn't look like an Anthropic API key (it starts with sk-ant-).";
  return null;
}

/** Last four characters, for showing which key is saved without revealing it. */
export function keyHint(key) {
  const k = String(key).trim();
  return `sk-ant-…${k.slice(-4)}`;
}

export function saveApiKey(db, userId, key, env = process.env) {
  const k = String(key).trim();
  db.prepare(
    `INSERT INTO api_keys (user_id, provider, encrypted_key, key_hint, created_at) VALUES (?, 'anthropic', ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET encrypted_key = excluded.encrypted_key, key_hint = excluded.key_hint, created_at = excluded.created_at`,
  ).run(userId, encryptSecret(k, env), keyHint(k), new Date().toISOString());
}

export function deleteApiKey(db, userId) {
  db.prepare("DELETE FROM api_keys WHERE user_id = ?").run(userId);
}

/** {hint, createdAt} for the saved key, or null. Never the key itself. */
export function apiKeyInfo(db, userId) {
  const row = db.prepare("SELECT key_hint, created_at FROM api_keys WHERE user_id = ?").get(userId);
  return row ? { hint: row.key_hint, createdAt: row.created_at } : null;
}

/** The decrypted key, for passing to a run. Server-side only. */
export function getApiKey(db, userId, env = process.env) {
  const row = db.prepare("SELECT encrypted_key FROM api_keys WHERE user_id = ?").get(userId);
  return row ? decryptSecret(row.encrypted_key, env) : null;
}

/**
 * Ask Anthropic whether the key works. Lists models, which is free.
 * @returns {Promise<{ok: true} | {ok: false, message: string}>}
 */
export async function checkKeyWithAnthropic(key, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchImpl("https://api.anthropic.com/v1/models?limit=1", {
      headers: { "x-api-key": String(key).trim(), "anthropic-version": "2023-06-01" },
      signal: controller.signal,
    });
    if (res.ok) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, message: "Anthropic rejected this key. Check it and try again." };
    return { ok: false, message: `Anthropic couldn't check the key right now (status ${res.status}). Try again shortly.` };
  } catch {
    return { ok: false, message: "Couldn't reach Anthropic to check the key. Try again shortly." };
  } finally {
    clearTimeout(timer);
  }
}

/** This calendar month in UTC, the period monthly caps apply to. */
export function currentMonth(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

/** Dollars of company-key usage a user has recorded this month. */
export function companySpendThisMonth(db, userId, now = new Date()) {
  const row = db
    .prepare("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_usage WHERE user_id = ? AND month = ? AND source = 'company'")
    .get(userId, currentMonth(now));
  return Number(row?.total ?? 0);
}

export function recordUsage(db, { userId, source, kind = "", inputTokens = 0, outputTokens = 0, costUsd = 0 }, now = new Date()) {
  db.prepare(
    `INSERT INTO ai_usage (user_id, month, source, kind, input_tokens, output_tokens, cost_usd, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(userId, currentMonth(now), source, kind, inputTokens | 0, outputTokens | 0, Number(costUsd) || 0, now.toISOString());
}
