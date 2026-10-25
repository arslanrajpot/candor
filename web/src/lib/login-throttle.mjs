// Brute-force protection for the sign-in route, which is reachable from the
// public internet. In-memory by design: one dashboard process, and a restart
// forgiving everyone is acceptable for a personal instance (a multi-instance
// deployment would move this to shared storage).
//
// Ceilings over a sliding window, each checked against its own key:
//   - per client address (lib/client-ip.mjs: what the proxy saw, not what the
//     client claims): stops one source hammering;
//   - per account (the sign-in route also checks "acct:<email>"): stops guesses
//     at one account spread over many addresses;
//   - global: a high safety ceiling only. It used to be 60 failures, which let
//     anyone lock every user out for 15 minutes by failing on purpose.
// A successful sign-in clears that key's failures.

import { trustedClientIp } from "./client-ip.mjs";

export const WINDOW_MS = 15 * 60 * 1000;
export const PER_CLIENT_MAX = 8;
export const GLOBAL_MAX = 1000;

/**
 * @param {{ now?: () => number, windowMs?: number, perClientMax?: number, globalMax?: number }} [opts]
 */
export function createLoginThrottle({ now = Date.now, windowMs = WINDOW_MS, perClientMax = PER_CLIENT_MAX, globalMax = GLOBAL_MAX } = {}) {
  /** @type {Map<string, number[]>} */
  const perClient = new Map();
  /** @type {number[]} */
  let global = [];

  const recent = (list) => list.filter((t) => now() - t < windowMs);

  return {
    /** @returns {{ allowed: true } | { allowed: false, retryAfterSec: number }} */
    check(client) {
      const mine = recent(perClient.get(client) ?? []);
      global = recent(global);
      const blocked = mine.length >= perClientMax ? mine : global.length >= globalMax ? global : null;
      if (!blocked) return { allowed: true };
      const retryAfterMs = Math.max(1000, windowMs - (now() - Math.min(...blocked)));
      return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
    },
    recordFailure(client) {
      const t = now();
      const mine = recent(perClient.get(client) ?? []);
      mine.push(t);
      perClient.set(client, mine);
      global.push(t);
      // Keep the map from growing without bound under a spread-out attack.
      if (perClient.size > 5000) {
        for (const [k, v] of perClient) if (recent(v).length === 0) perClient.delete(k);
      }
    },
    recordSuccess(client) {
      perClient.delete(client);
    },
  };
}

/** The caller's address as the proxy in front of us reports it, else a shared bucket. */
export function clientKey(headers) {
  return trustedClientIp(headers);
}
