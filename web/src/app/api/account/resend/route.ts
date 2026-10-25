import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { getUserByEmail, issueEmailToken, normalizeEmail } from "@/lib/accounts/users.mjs";
import { sendVerificationEmail } from "@/lib/accounts/mailer.mjs";
import { accountsDb, linkBase } from "@/lib/accounts/server";
import { HOUR, limited, mayEmail, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "resend", 5, HOUR);
  if (tooMany) return tooMany;
  const body = await readJsonObject<{ email?: unknown }>(req);
  const db = accountsDb();
  const user = getUserByEmail(db, normalizeEmail(body?.email));
  if (user && user.status === "unverified" && mayEmail(user.email, "verify")) {
    const token = issueEmailToken(db, user.id, "verify");
    await sendVerificationEmail(user.email, `${linkBase(req)}/verify-email?token=${token}`).catch((err) =>
      console.error("[accounts] resend failed:", (err as Error).message),
    );
  }
  return NextResponse.json({ ok: true, message: "If that address is waiting for confirmation, we've sent a new link." });
}
