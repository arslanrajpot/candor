import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { getUserByEmail, issueEmailToken, normalizeEmail } from "@/lib/accounts/users.mjs";
import { sendPasswordResetEmail } from "@/lib/accounts/mailer.mjs";
import { accountsDb, linkBase } from "@/lib/accounts/server";
import { HOUR, limited, mayEmail, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "forgot", 5, HOUR);
  if (tooMany) return tooMany;
  const body = await readJsonObject<{ email?: unknown }>(req);
  const db = accountsDb();
  const user = getUserByEmail(db, normalizeEmail(body?.email));
  if (user && user.status !== "disabled" && mayEmail(user.email, "reset")) {
    const token = issueEmailToken(db, user.id, "reset");
    await sendPasswordResetEmail(user.email, `${linkBase(req)}/reset-password?token=${token}`).catch((err) =>
      console.error("[accounts] reset email failed:", (err as Error).message),
    );
  }
  return NextResponse.json({ ok: true, message: "If an account uses that address, we've emailed a reset link." });
}
