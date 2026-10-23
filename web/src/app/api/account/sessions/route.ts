import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { signOutEverywhere } from "@/lib/accounts/account-data.mjs";
import { accountsDb, clearSessionCookie, currentAccount } from "@/lib/accounts/server";
import { bad, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// Sign out on every device: a session cookie copied or left on another
// computer stops working at once, instead of lasting until it expires.
export function DELETE(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign in first.", 401);
  signOutEverywhere(accountsDb(), user.id);
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res, req);
  return res;
}
