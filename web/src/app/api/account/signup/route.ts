import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { adminEmails } from "@/lib/accounts/config.mjs";
import { passwordProblem } from "@/lib/accounts/passwords.mjs";
import { createUser, getUserByEmail, isValidEmail, issueEmailToken, normalizeEmail } from "@/lib/accounts/users.mjs";
import { sendVerificationEmail } from "@/lib/accounts/mailer.mjs";
import { accountsDb, linkBase } from "@/lib/accounts/server";
import { HOUR, bad, limited, mayEmail, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// The same answer whether or not the address already has an account, so the
// form cannot be used to find out who uses the service.
const CHECK_EMAIL = { ok: true, message: "Check your inbox for a link to confirm your email address." };

export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "signup", 5, HOUR);
  if (tooMany) return tooMany;

  const body = await readJsonObject<{ name?: unknown; email?: unknown; password?: unknown }>(req);
  if (!body) return bad("Invalid request.");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = normalizeEmail(body.email);
  if (!name) return bad("Enter your name.");
  if (!isValidEmail(email)) return bad("Enter a valid email address.");
  const problem = passwordProblem(body.password);
  if (problem) return bad(problem);

  const db = accountsDb();
  const existing = getUserByEmail(db, email);
  if (existing) {
    // An unconfirmed account gets a new confirmation link carrying this
    // submission's password; the stored password is left alone. Confirming
    // needs the inbox AND a password chosen at sign-up (users.mjs confirmEmail),
    // so whoever registered the address first can't take the account over.
    // An active account: say nothing.
    if (existing.status === "unverified" && mayEmail(email, "verify")) {
      const token = issueEmailToken(db, existing.id, "verify", Date.now(), { pendingPassword: body.password as string });
      await sendVerificationEmail(email, `${linkBase(req)}/verify-email?token=${token}`).catch(() => {});
    }
    return NextResponse.json(CHECK_EMAIL);
  }

  const user = createUser(db, { email, name, password: body.password as string, adminEmails: adminEmails() });
  const token = issueEmailToken(db, user.id, "verify");
  try {
    await sendVerificationEmail(email, `${linkBase(req)}/verify-email?token=${token}`);
  } catch (err) {
    console.error("[accounts] could not send verification email:", (err as Error).message);
    return bad("Your account was created, but we couldn't send the confirmation email. Try “Resend” on the sign-in page.", 502);
  }
  return NextResponse.json(CHECK_EMAIL);
}
