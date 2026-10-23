import { NextResponse } from "next/server";
import { careerOpsRoot } from "@/lib/career-ops";
import { exportAccount } from "@/lib/accounts/account-data.mjs";
import { currentAccount } from "@/lib/accounts/server";
import { bad, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A copy of everything this account holds: its profile, CV, reports, tracker,
// documents and generated files, plus the account record. JSON, one file.
export function GET() {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign in first.", 401);
  if (user.role === "admin") return bad("The administrator's data is the service's own data folder; copy it from candor-data instead.", 400);
  const data = exportAccount({ user, root: careerOpsRoot() });
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="candor-export-${day}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
