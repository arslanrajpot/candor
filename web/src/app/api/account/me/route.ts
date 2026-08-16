import { NextResponse } from "next/server";
import { publicUser } from "@/lib/accounts/users.mjs";
import { currentAccount } from "@/lib/accounts/server";
import { isMultiUser } from "@/lib/accounts/config.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!isMultiUser()) return NextResponse.json({ multiUser: false, user: null });
  return NextResponse.json({ multiUser: true, user: publicUser(currentAccount()) });
}
