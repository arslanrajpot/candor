import { NextResponse } from "next/server";
import { readiness, syncStatus } from "@/lib/readiness.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { bad, multiUserOff, notEnabled } from "@/lib/accounts/http";

// The data sync's health for the administrator: when candor-data was last
// synced and the last problem (a conflict saved to a rescue branch, a failed
// push). Written by scripts/render-start.sh.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  if (multiUserOff()) return notEnabled();
  if (currentAccount()?.role !== "admin") return bad("Administrator only.", 403);
  const ready = readiness({
    accountsOpen: () => {
      accountsDb().prepare("SELECT 1").get();
      return true;
    },
  });
  return NextResponse.json({ ...ready, sync: syncStatus() }, { headers: { "Cache-Control": "no-store" } });
}
