import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { passwordProblem } from "@/lib/accounts/passwords.mjs";
import { consumeEmailToken, getUserById, markEmailVerified, recordLogin, setPassword } from "@/lib/accounts/users.mjs";
import { accountsDb, setSessionCookie, type AccountRow } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "reset", 10, HOUR);
  if (tooMany) return tooMany;
  const body = await readJsonObject<{ token?: unknown; password?: unknown }>(req);
  if (!body) return bad("Invalid request.");
  const problem = passwordProblem(body.password);
  if (problem) return bad(problem);

  const db = accountsDb();
  const userId = consumeEmailToken(db, body.token, "reset");
  if (!userId) return bad("This reset link is invalid or has expired. Ask for a new one.");
  const current = getUserById(db, userId) as AccountRow | null;
  if (!current || current.status === "disabled") return bad("This account is disabled. Contact the administrator.", 403);

  setPassword(db, userId, body.password as string);
  // Using the emailed link proves the address, so an unconfirmed account is confirmed too.
  const user = markEmailVerified(db, userId) as AccountRow;
  recordLogin(db, userId);
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, req, user);
  return res;
}
