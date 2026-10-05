import { NextResponse } from "next/server";
import { readiness } from "@/lib/readiness.mjs";
import { accountsDb } from "@/lib/accounts/server";

// Readiness probe: 200 once this instance can serve signed-in users (its data
// has been restored and the accounts database opens), 503 until then. Public
// like /api/health and just as quiet: three booleans, nothing about any user.
// /api/health stays the liveness check Render uses, so a slow first sync never
// fails a deploy.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const state = readiness({
    accountsOpen: () => {
      accountsDb().prepare("SELECT 1").get();
      return true;
    },
  });
  return NextResponse.json(state, { status: state.ready ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
