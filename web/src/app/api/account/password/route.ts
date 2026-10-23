import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { passwordProblem, verifyAccountPassword } from "@/lib/accounts/passwords.mjs";
import { getUserById, setPassword } from "@/lib/accounts/users.mjs";
import { accountsDb, currentAccount, setSessionCookie, type AccountRow } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// Change the password while signed in. Every other session ends; this one
// gets a fresh cookie so the user stays signed in here.
export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "change-password", 10, HOUR);
  if (tooMany) return tooMany;
  const user = currentAccount();
  if (!user) return bad("Sign in first.", 401);
  const body = await readJsonObject<{ current?: unknown; password?: unknown }>(req);
  const db = accountsDb();
  const stored = (getUserById(db, user.id) as { password_hash?: string } | null)?.password_hash ?? "";
  if (typeof body?.current !== "string" || !stored || !verifyAccountPassword(body.current, stored)) {
    return bad("Your current password isn't right.", 403);
  }
  const problem = passwordProblem(body.password);
  if (problem) return bad(problem);
  const updated = setPassword(db, user.id, body.password as string) as AccountRow;
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, req, updated);
  return res;
}
