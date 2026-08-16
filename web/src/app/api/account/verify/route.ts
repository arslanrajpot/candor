import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { consumeEmailToken, markEmailVerified, recordLogin } from "@/lib/accounts/users.mjs";
import { accountsDb, setSessionCookie, type AccountRow } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "verify", 20, HOUR);
  if (tooMany) return tooMany;
  const body = await readJsonObject<{ token?: unknown }>(req);
  const db = accountsDb();
  const userId = consumeEmailToken(db, body?.token, "verify");
  if (!userId) return bad("This confirmation link is invalid or has expired. Sign in to get a new one.", 400);
  const user = markEmailVerified(db, userId) as AccountRow;
  if (!user || user.status !== "active") return bad("This account can't be activated. Contact the administrator.", 403);
  recordLogin(db, user.id);
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, req, user);
  return res;
}
