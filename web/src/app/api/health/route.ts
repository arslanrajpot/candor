import { NextResponse } from "next/server";

// Liveness probe: answers as soon as the Next server is up, without touching
// the user's data, spawning anything, or rendering the app shell. Public (see
// src/lib/public-routes.mjs) so a signed-out caller — the portfolio page that
// links here, or a human checking whether the free-tier instance has woken —
// gets a 200 instead of a redirect. Returns nothing about the user.
//
// Not a keep-alive target: hitting it on a timer to stop the host from
// sleeping is deliberately not something this project does.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
