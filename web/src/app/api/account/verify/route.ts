import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { confirmEmail, recordLogin } from "@/lib/accounts/users.mjs";
import { accountsDb, setSessionCookie, type AccountRow } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "verify", 20, HOUR);
  if (tooMany) return tooMany;
  const body = await readJsonObject<{ token?: unknown; password?: unknown }>(req);
  const db = accountsDb();
  const result = confirmEmail(db, body?.token, body?.password);
  if (result.error === "wrong-password") {
    return bad("That isn't the password you signed up with. Try again, or sign up again to choose a new one.", 400, { code: "wrong-password" });
  }
  if (!result.user) return bad("This confirmation link is invalid or has expired. Sign in to get a new one.", 400);
  const user = result.user as AccountRow;
  if (user.status !== "active") return bad("This account can't be activated. Contact the administrator.", 403);
  recordLogin(db, user.id);
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, req, user);
  return res;
}
