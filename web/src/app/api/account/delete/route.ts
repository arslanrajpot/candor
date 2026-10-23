import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { careerOpsRoot, ownerDataRoot } from "@/lib/career-ops";
import { readJsonObject } from "@/lib/json-body";
import { workspacesDir } from "@/lib/accounts/config.mjs";
import { verifyAccountPassword } from "@/lib/accounts/passwords.mjs";
import { getUserById } from "@/lib/accounts/users.mjs";
import { deleteAccount, deleteBlocker } from "@/lib/accounts/account-data.mjs";
import { accountsDb, clearSessionCookie, currentAccount } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// Delete the signed-in account and everything in its workspace. Needs the
// current password, so a session left open on a shared computer can't do it.
export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const tooMany = limited(req, "delete-account", 5, HOUR);
  if (tooMany) return tooMany;
  const user = currentAccount();
  if (!user) return bad("Sign in first.", 401);
  const blocker = deleteBlocker(user);
  if (blocker) return bad(blocker, 403);
  const body = await readJsonObject<{ password?: unknown }>(req);
  const db = accountsDb();
  const stored = (getUserById(db, user.id) as { password_hash?: string } | null)?.password_hash ?? "";
  if (typeof body?.password !== "string" || !stored || !verifyAccountPassword(body.password, stored)) {
    return bad("That password isn't right.", 403);
  }
  try {
    deleteAccount({ db, user, root: careerOpsRoot(), workspacesDir: workspacesDir(ownerDataRoot()) });
  } catch (err) {
    console.error("[accounts] could not delete account:", (err as Error).message);
    return bad("The account couldn't be deleted. Nothing was removed; try again or contact the administrator.", 500);
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res, req);
  return res;
}
