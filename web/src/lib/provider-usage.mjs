// Token use reported by web/scripts/provider-eval.mjs on stderr as
// "[usage] {json}", so provider evaluations show tokens (and cost, when the
// provider reports it) like agent runs do.
const PREFIX = "[usage] ";

/** @returns {{ tokens: number, costUsd: number | null } | null} */
export function parseUsageLine(line) {
  const s = String(line ?? "").trim();
  if (!s.startsWith(PREFIX)) return null;
  try {
    const u = JSON.parse(s.slice(PREFIX.length));
    const tokens = (Number(u.input_tokens) || 0) + (Number(u.output_tokens) || 0);
    const cost = Number(u.cost_usd);
    return { tokens, costUsd: Number.isFinite(cost) ? cost : null };
  } catch {
    return null;
  }
}
