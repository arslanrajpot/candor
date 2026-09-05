import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// Record that the user wants the admin-paid plan. The admin sees requests on
// the Users page; nothing is granted automatically.
export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign-in required.", 401);
  const tooMany = limited(req, `request-plan:${user.id}`, 5, HOUR);
  if (tooMany) return tooMany;
  const requestedAt = new Date().toISOString();
  accountsDb().prepare("UPDATE users SET subscription_requested_at = ? WHERE id = ?").run(requestedAt, user.id);
  return NextResponse.json({ ok: true, requestedAt });
}
