// The web's reading of data/posting-status.json, written by the scanner
// (lib/posting-presence.mjs in the core, which owns the rules; the thresholds
// here must match it, and tests/lib/posting-presence-parity.test.mjs checks).

export const LIKELY_CLOSED_AFTER = 2;
export const CLOSED_AFTER = 4;

/** url -> "likely-closed" | "closed" for postings that stopped appearing on their board. */
export function presenceByUrl(text) {
  const out = new Map();
  let state;
  try {
    state = JSON.parse(String(text ?? ""));
  } catch {
    return out;
  }
  if (state?.version !== 1 || !state.postings || typeof state.postings !== "object") return out;
  for (const [url, entry] of Object.entries(state.postings)) {
    const misses = Number(entry?.misses) || 0;
    if (misses >= CLOSED_AFTER) out.set(url, "closed");
    else if (misses >= LIKELY_CLOSED_AFTER) out.set(url, "likely-closed");
  }
  return out;
}
