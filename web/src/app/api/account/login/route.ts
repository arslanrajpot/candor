import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { checkCredentials, normalizeEmail, recordLogin } from "@/lib/accounts/users.mjs";
import { clientKey, createLoginThrottle } from "@/lib/login-throttle.mjs";
import { accountsDb, setSessionCookie, type AccountRow } from "@/lib/accounts/server";
import { bad, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

const throttle = createLoginThrottle();

export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const client = clientKey(req.headers);
  const body = await readJsonObject<{ email?: unknown; password?: unknown }>(req);
  if (!body) return bad("Invalid request.");
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) return bad("Enter your email and password.");
  // Per address and per account: guesses at one account from many addresses are capped too.
  const account = `acct:${email}`;
  const gate = [throttle.check(client), throttle.check(account)].find((g) => !g.allowed);
  if (gate && !gate.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Try again later." },
      { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } },
    );
  }

  const db = accountsDb();
  const user = checkCredentials(db, email, password) as AccountRow | null;
  if (!user) {
    throttle.recordFailure(client);
    throttle.recordFailure(account);
    return bad("Incorrect email or password.", 401);
  }
  throttle.recordSuccess(client);
  throttle.recordSuccess(account);
  if (user.status === "unverified") {
    return bad("Confirm your email address first. We can send you a new link.", 403, { code: "unverified" });
  }
  if (user.status !== "active") return bad("This account is disabled. Contact the administrator.", 403);

  recordLogin(db, user.id);
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, req, user);
  return res;
}
