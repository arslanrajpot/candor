/**
 * posting-presence.mjs — notice when a posting disappears from its own board.
 *
 * A posting in the inbox stays there until something prunes it, even after the
 * employer took it down. But every scan already downloads each company's full
 * board, so "no longer listed on the last few scans" is a strong, free signal
 * that the role is closed. This keeps one small record per inbox posting:
 * which board lists it, when it was first and last seen there, and how many
 * scans in a row it has been missing. The web inbox shows a "Likely closed"
 * badge, and hides postings that are clearly gone (never deletes them).
 *
 * A miss counts ONLY when the board was fetched completely: a provider that
 * returns the whole board in one response, a fetch that succeeded, and a
 * non-empty listing. A timeout, an error, a capped or paginated listing never
 * counts, because a false "closed" would hide a real job.
 *
 * Stored in data/posting-status.json:
 *   { "version": 1, "postings": { "<url>": { board, firstSeen, lastSeen, misses } } }
 */

/** Providers whose one fetch returns a company's entire board (no paging, no cap). */
export const FULL_LISTING_PROVIDERS = new Set(['greenhouse', 'lever', 'ashby']);

export const LIKELY_CLOSED_AFTER = 2;
export const CLOSED_AFTER = 4;
export const FORGET_AFTER_DAYS = 60;

export function emptyPresence() {
  return { version: 1, postings: {} };
}

/** Parse the stored file; anything unreadable starts fresh rather than failing a scan. */
export function parsePresence(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && parsed.version === 1 && parsed.postings && typeof parsed.postings === 'object') return parsed;
  } catch {
    /* start fresh */
  }
  return emptyPresence();
}

/**
 * Record one complete board fetch.
 * @param {{version: 1, postings: Record<string, {board: string, firstSeen: string, lastSeen: string, misses: number}>}} state
 * @param {{ board: string, listed: Iterable<string>, tracked: Set<string>, today: string }} fetch
 *   listed: every posting URL the board returned; tracked: the inbox's pending URLs
 */
export function recordBoardFetch(state, { board, listed, tracked, today }) {
  const listedSet = new Set(listed);
  if (listedSet.size === 0) return state; // an empty listing is never evidence
  for (const url of listedSet) {
    if (!tracked.has(url)) continue;
    const entry = state.postings[url];
    state.postings[url] = { board, firstSeen: entry?.firstSeen ?? today, lastSeen: today, misses: 0 };
  }
  for (const [url, entry] of Object.entries(state.postings)) {
    if (entry.board !== board || listedSet.has(url) || entry.lastCounted === today) continue;
    // One miss per day at most, however many scans run that day.
    state.postings[url] = { ...entry, misses: (entry.misses || 0) + 1, lastCounted: today };
  }
  return state;
}

/** Drop postings no longer in the inbox, and anything unseen for FORGET_AFTER_DAYS. */
export function prunePresence(state, { tracked, today, forgetAfterDays = FORGET_AFTER_DAYS }) {
  const cutoff = Date.parse(today) - forgetAfterDays * 86_400_000;
  for (const [url, entry] of Object.entries(state.postings)) {
    if (!tracked.has(url) || Date.parse(entry.lastSeen) < cutoff) delete state.postings[url];
  }
  return state;
}

/** "open", "likely-closed" or "closed" for one stored entry (missing entry: open). */
export function presenceStatus(entry) {
  const misses = entry?.misses || 0;
  if (misses >= CLOSED_AFTER) return 'closed';
  if (misses >= LIKELY_CLOSED_AFTER) return 'likely-closed';
  return 'open';
}
