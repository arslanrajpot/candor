// OpenAI-compatible model providers a user can pick for evaluations.
//
// Evaluations are a single model call (no tools), so any provider speaking the
// OpenAI chat-completions format works: OpenRouter's free models, NVIDIA,
// Gemini, Groq, DeepSeek, Qwen, Kimi. Only these fixed endpoints are offered to
// users, so the server never calls an address a user typed; a custom endpoint
// is for the administrator only.
import { decryptSecret, encryptSecret } from "./keys.mjs";

export const PROVIDERS = Object.freeze({
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    note: "One key for many models, including free ones (marked free). Free models have daily request limits.",
    dataNote: "Your CV and the job post are sent to OpenRouter and the model's host. Free models may log prompts.",
  },
  nvidia: {
    label: "NVIDIA",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    keyUrl: "https://build.nvidia.com",
    note: "NVIDIA's API catalogue, including Nemotron models.",
    dataNote: "Your CV and the job post are sent to NVIDIA.",
  },
  gemini: {
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/apikey",
    note: "Has a free tier.",
    dataNote: "Your CV and the job post are sent to Google. On the free tier Google may use them to improve its products.",
  },
  groq: {
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    note: "Fast open models with a free tier.",
    dataNote: "Your CV and the job post are sent to Groq.",
  },
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    keyUrl: "https://platform.deepseek.com/api_keys",
    note: "Low-cost paid API.",
    dataNote: "Your CV and the job post are sent to DeepSeek, a company based in China.",
  },
  qwen: {
    label: "Qwen (Alibaba Cloud)",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    keyUrl: "https://modelstudio.console.alibabacloud.com",
    note: "Alibaba's Qwen models (international endpoint).",
    dataNote: "Your CV and the job post are sent to Alibaba Cloud.",
  },
  kimi: {
    label: "Kimi (Moonshot AI)",
    baseUrl: "https://api.moonshot.ai/v1",
    keyUrl: "https://platform.moonshot.ai/console/api-keys",
    note: "Moonshot's Kimi models.",
    dataNote: "Your CV and the job post are sent to Moonshot AI, a company based in China.",
  },
  custom: {
    label: "Custom endpoint",
    baseUrl: "",
    adminOnly: true,
    note: "Any OpenAI-compatible endpoint (https only).",
    dataNote: "Your CV and the job post are sent to the endpoint you enter.",
  },
});

/** The presets a given user may choose from, for the UI. */
export function providerChoices(isAdmin) {
  return Object.entries(PROVIDERS)
    .filter(([, p]) => isAdmin || !p.adminOnly)
    .map(([id, p]) => ({ id, label: p.label, note: p.note, dataNote: p.dataNote, keyUrl: p.keyUrl ?? null, custom: id === "custom" }));
}

/**
 * Resolve and validate a provider choice.
 * @returns {{ok: true, provider: string, baseUrl: string} | {ok: false, error: string}}
 */
export function resolveProvider({ provider, baseUrl, isAdmin }) {
  const preset = PROVIDERS[provider];
  if (!preset) return { ok: false, error: "Choose a provider." };
  if (preset.adminOnly && !isAdmin) return { ok: false, error: "Custom endpoints are available to the administrator only." };
  if (provider !== "custom") return { ok: true, provider, baseUrl: preset.baseUrl };
  let url;
  try {
    url = new URL(String(baseUrl ?? "").trim());
  } catch {
    return { ok: false, error: "Enter the endpoint's base URL, e.g. https://example.com/v1" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "The endpoint must use https." };
  return { ok: true, provider, baseUrl: url.toString().replace(/\/+$/, "") };
}

export function keyProblem(key) {
  const k = String(key ?? "").trim();
  if (!k) return "Paste the provider's API key.";
  if (k.length < 8 || k.length > 512 || /\s/.test(k)) return "That doesn't look like an API key.";
  return null;
}

export function providerKeyHint(key) {
  const k = String(key).trim();
  return `…${k.slice(-4)}`;
}

/** A model entry from a provider's /models listing, normalised. */
export function normaliseModels(provider, json) {
  const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  const models = rows
    .map((m) => {
      const id = typeof m?.id === "string" ? m.id : "";
      if (!id) return null;
      // Drop models that can't write text (music, image, video, speech).
      const outputs = m.architecture?.output_modalities;
      if (Array.isArray(outputs) && !outputs.includes("text")) return null;
      const pricing = m.pricing ?? {};
      const free = id.endsWith(":free") || (pricing.prompt !== undefined && Number(pricing.prompt) === 0 && Number(pricing.completion) === 0);
      return { id, name: typeof m.name === "string" ? m.name : id, free: provider === "openrouter" ? free : false, context: Number(m.context_length) || null };
    })
    .filter(Boolean)
    // Embedding, speech and image models can't write an evaluation.
    .filter((m) => !/(embed|whisper|tts|speech|audio|image|imagen|lyria|music|video|veo|sora|dall-?e|flux|vision-only|moderation|rerank|guard)/i.test(m.id));
  models.sort((a, b) => Number(b.free) - Number(a.free) || a.id.localeCompare(b.id));
  return models;
}

/**
 * List a provider's models. Not a key check: some providers (OpenRouter) list
 * models publicly. testModel() below is what proves the key and model work.
 * @returns {Promise<{ok: true, models: Array<{id: string, name: string, free: boolean}>} | {ok: false, error: string}>}
 */
export async function listModels({ provider, baseUrl, key, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchImpl(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${String(key).trim()}`, Accept: "application/json" },
      signal: controller.signal,
      redirect: "error",
    });
    if (res.status === 401 || res.status === 403) return { ok: false, error: "The provider rejected this key." };
    if (!res.ok) return { ok: false, error: `The provider couldn't list models right now (status ${res.status}).` };
    const models = normaliseModels(provider, await res.json().catch(() => null));
    if (models.length === 0) return { ok: false, error: "This provider returned no usable models for this key." };
    return { ok: true, models: models.slice(0, 800) };
  } catch {
    return { ok: false, error: "Couldn't reach the provider. Check the key and try again." };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send the chosen model a tiny request (a few tokens) to prove the key and the
 * model both work before saving them. A rate-limit reply still proves the key.
 * @returns {Promise<{ok: true, note?: string} | {ok: false, error: string}>}
 */
export async function testModel({ baseUrl, key, model, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const res = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${String(key).trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: "user", content: "Reply with: OK" }] }),
      signal: controller.signal,
      redirect: "error",
    });
    if (res.ok) return { ok: true };
    const detail = (await res.text().catch(() => "")).slice(0, 200).replace(/\s+/g, " ");
    if (res.status === 401 || res.status === 403) return { ok: false, error: "The provider rejected this key." };
    if (res.status === 404) return { ok: false, error: "This model isn't available with this key. Pick another." };
    if (res.status === 429) return { ok: true, note: "The provider is rate-limiting right now, but the key works." };
    if (res.status === 402) return { ok: false, error: "This model needs credit on your provider account. Pick a free model or add credit." };
    return { ok: false, error: `The model didn't answer a test request (status ${res.status}). ${detail}`.trim() };
  } catch {
    return { ok: false, error: "Couldn't reach the provider to test the model. Try again." };
  } finally {
    clearTimeout(timer);
  }
}

export function saveProviderSetting(db, userId, { provider, baseUrl, model, key }, env = process.env) {
  db.prepare(
    `INSERT INTO provider_settings (user_id, provider, base_url, model, encrypted_key, key_hint, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET provider = excluded.provider, base_url = excluded.base_url, model = excluded.model,
       encrypted_key = excluded.encrypted_key, key_hint = excluded.key_hint, updated_at = excluded.updated_at`,
  ).run(userId, provider, baseUrl, String(model).trim(), encryptSecret(String(key).trim(), env), providerKeyHint(key), new Date().toISOString());
}

/** Change only the model, keeping the saved key. */
export function updateProviderModel(db, userId, model) {
  return db.prepare("UPDATE provider_settings SET model = ?, updated_at = ? WHERE user_id = ?").run(String(model).trim(), new Date().toISOString(), userId).changes === 1;
}

export function deleteProviderSetting(db, userId) {
  db.prepare("DELETE FROM provider_settings WHERE user_id = ?").run(userId);
}

/** What the UI may show: never the key. */
export function providerInfo(db, userId) {
  const row = db.prepare("SELECT provider, base_url, model, key_hint, updated_at FROM provider_settings WHERE user_id = ?").get(userId);
  if (!row) return null;
  return { provider: row.provider, label: PROVIDERS[row.provider]?.label ?? row.provider, baseUrl: row.base_url, model: row.model, keyHint: row.key_hint, updatedAt: row.updated_at };
}

/** The full setting including the decrypted key, for starting a run. Server-side only. */
export function providerForRun(db, userId, env = process.env) {
  const row = db.prepare("SELECT * FROM provider_settings WHERE user_id = ?").get(userId);
  if (!row) return null;
  return { provider: row.provider, baseUrl: row.base_url, model: row.model, key: decryptSecret(row.encrypted_key, env) };
}

/** Saved key for a provider choice, so the user can switch models without re-pasting it. */
export function savedKeyFor(db, userId, provider, baseUrl, env = process.env) {
  const row = db.prepare("SELECT * FROM provider_settings WHERE user_id = ?").get(userId);
  if (!row || row.provider !== provider || row.base_url !== baseUrl) return null;
  return decryptSecret(row.encrypted_key, env);
}
