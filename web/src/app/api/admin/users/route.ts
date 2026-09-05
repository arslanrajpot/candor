import { NextResponse } from "next/server";
import { listUsersForAdmin } from "@/lib/accounts/admin.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { bad, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (multiUserOff()) return notEnabled();
  if (currentAccount()?.role !== "admin") return bad("Administrator only.", 403);
  return NextResponse.json({ users: listUsersForAdmin(accountsDb()) });
}
