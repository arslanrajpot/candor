/**
 * Format non-fatal run warnings for the run log.
 *
 * Warnings often come from a script's stderr, which already starts its lines
 * with "⚠️  ". Prefixing another sign printed "⚠️ ⚠️ CV is 3 pages", and the
 * first warning was glued onto the agent's last line (its VERDICT), so the job
 * card's one-line summary swallowed the warnings too. This strips any leading
 * signs, adds exactly one, and starts the block on a fresh line.
 * @param {string[]} warnings
 * @returns {string} "" when there is nothing to show
 */
export function formatRunWarnings(warnings) {
  const lines = (warnings || [])
    .map((w) => String(w).replace(/^(?:\s|⚠|️)+/u, "").trim())
    .filter(Boolean)
    .map((w) => `⚠️ ${w}`);
  return lines.length ? `\n${lines.join("\n")}\n` : "";
}
