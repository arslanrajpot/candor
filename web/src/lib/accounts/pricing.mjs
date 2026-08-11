// Token prices for metering the company key (USD per million tokens), from
// Anthropic's published first-party API rates (cached 2026-11-03). Cache writes
// cost 1.25x input for the 5-minute TTL and 2x for the 1-hour TTL; cache reads
// a per-model fraction of input. A model missing from the table is priced at
// the most expensive entry, so an unknown model can never slip past a cap.
const TABLE = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-mythos-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-mythos-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};
const FALLBACK = { input: 10, output: 50, cacheRead: 1 };

/** Prices for a model id, tolerating dated or suffixed ids (e.g. "claude-sonnet-5-5-20260101", "[1m]"). */
export function pricesFor(model) {
  const id = String(model ?? "").toLowerCase();
  if (TABLE[id]) return TABLE[id];
  const match = Object.keys(TABLE)
    .filter((k) => id.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return match ? TABLE[match] : FALLBACK;
}

/**
 * Dollar cost of one Messages API response's usage block.
 * input_tokens is only the uncached remainder; cache writes and reads are separate fields.
 */
export function costOf(model, usage = {}) {
  const p = pricesFor(model);
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const write1h = n(usage.cache_creation?.ephemeral_1h_input_tokens);
  const writeTotal = n(usage.cache_creation_input_tokens);
  const write5m = Math.max(0, writeTotal - write1h);
  const perToken =
    n(usage.input_tokens) * p.input +
    write5m * p.input * 1.25 +
    write1h * p.input * 2 +
    n(usage.cache_read_input_tokens) * p.cacheRead +
    n(usage.output_tokens) * p.output;
  return perToken / 1_000_000;
}
