// Server-side helpers for the account routes: the accounts database handle,
// the signed-in account, session cookies and email link bases.
import type { NextRequest, NextResponse } from "next/server";
import { ownerDataRoot } from "@/lib/career-ops";
import { isMultiUser, publicBaseUrl, sessionSecret } from "@/lib/accounts/config.mjs";
import { accountsDbPath, openAccountsDb } from "@/lib/accounts/db.mjs";
import { ACCOUNT_SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, createAccountToken } from "@/lib/accounts/session.mjs";
import { currentTenant } from "@/lib/accounts/tenant.mjs";

export type AccountRow = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  status: "unverified" | "active" | "disabled";
  session_version: number;
  plan: "none" | "company";
  monthly_cap_usd: number;
  subscription_requested_at: string | null;
  os_uid: number | null;
  created_at: string;
  last_login_at: string | null;
};

export function accountsDb() {
  return openAccountsDb(accountsDbPath(ownerDataRoot()));
}

/** The signed-in, active account for this request, or null (also null when multi-user mode is off). */
export function currentAccount(): AccountRow | null {
  if (!isMultiUser()) return null;
  return (currentTenant(ownerDataRoot()).user as AccountRow | null) ?? null;
}

function isSecureRequest(req: NextRequest): boolean {
  return req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:";
}

export function setSessionCookie(res: NextResponse, req: NextRequest, user: AccountRow) {
  const token = createAccountToken(
    { userId: user.id, sessionVersion: user.session_version, role: user.role },
    sessionSecret(),
  );
  res.cookies.set(ACCOUNT_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse, req: NextRequest) {
  res.cookies.set(ACCOUNT_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

/** Base URL for links in emails: CANDOR_PUBLIC_URL, else the request's own origin. */
export function linkBase(req: NextRequest): string {
  const configured = publicBaseUrl();
  if (configured) return configured;
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const host = req.headers.get("host") || req.nextUrl.host;
  return `${proto}://${host}`;
}

import { AiAccessError, prepareAiRun } from "@/lib/accounts/ai-runtime.mjs";

/**
 * Check that the signed-in user may start an AI run, before the route does any
 * work. Returns a JSON Response to send back when they may not; otherwise
 * whether the run must use Claude (always, for a regular user in multi-user
 * mode, since their key is an Anthropic key).
 */
export type AiRunPlan = {
  /** The runner to use instead of the requested CLI: "claude", "provider", or null for no change. */
  cliId: "claude" | "provider" | null;
  /** True when a regular user's run must use Claude (kept for the agent-only routes). */
  forceClaude: boolean;
  /** Extra environment for the owner's provider runs (a user's is applied at spawn). */
  env: Record<string, string> | null;
  /**
   * Give the run slot back when the route stops before starting the run (a
   * closed posting, a missing file…). Without it the slot stayed taken for a
   * minute and every other user got "another run is in progress". A no-op once
   * a run process exists (it is released when the run ends) and for the owner.
   */
  abandon: () => void;
};

export async function authorizeAiRun(kind: string): Promise<Response | AiRunPlan> {
  try {
    const launch = (await prepareAiRun({ adminRoot: ownerDataRoot(), kind })) as
      | { owner?: boolean; cliId: "claude" | "provider"; env: Record<string, string>; abandon?: () => void }
      | null;
    if (!launch) return { cliId: null, forceClaude: false, env: null, abandon: () => {} };
    const abandon = () => launch.abandon?.();
    return { cliId: launch.cliId, forceClaude: launch.cliId === "claude", env: launch.owner ? launch.env : null, abandon };
  } catch (err) {
    return aiErrorResponse(err);
  }
}

/** A JSON Response for an AiAccessError (or any spawn failure). */
export function aiErrorResponse(err: unknown, fallbackStatus = 500): Response {
  const status = err instanceof AiAccessError ? (err as AiAccessError & { status: number }).status : fallbackStatus;
  const code = err instanceof AiAccessError ? (err as AiAccessError & { code: string }).code : undefined;
  const message = err instanceof Error ? err.message : "failed to start the CLI";
  return new Response(JSON.stringify({ error: message, code, accessPage: code ? "/account" : undefined }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
