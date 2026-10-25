// Small shared pieces for the /api/account/* route handlers.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isMultiUser } from "@/lib/accounts/config.mjs";
import { checkRateLimit, clientIp } from "@/lib/rolescore/rate-limit.mjs";

export function notEnabled() {
  return NextResponse.json({ error: "Accounts are not enabled on this server." }, { status: 404 });
}

export function multiUserOff() {
  return !isMultiUser();
}

export function bad(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Per-IP limit for an account action; returns a 429 response when exceeded. */
export function limited(req: NextRequest, action: string, limit: number, windowMs: number) {
  const gate = checkRateLimit(`${action}:${clientIp(req)}`, limit, windowMs);
  if (gate.allowed) return null;
  return NextResponse.json(
    { error: "Too many attempts. Please wait a few minutes and try again." },
    { status: 429, headers: { "Retry-After": String(Math.ceil(gate.retryAfterMs / 1000)) } },
  );
}

export const HOUR = 60 * 60 * 1000;

/**
 * Whether another account email (confirmation, reset) may go to this address
 * now: at most 3 an hour per address and kind, whatever the sender's IP, so the
 * forms can't flood someone's inbox or use up the daily email quota. Callers
 * answer the same either way, so this reveals nothing about the account.
 */
export function mayEmail(address: string, kind: string): boolean {
  return checkRateLimit(`mail:${kind}:${String(address).toLowerCase()}`, 3, HOUR).allowed;
}
