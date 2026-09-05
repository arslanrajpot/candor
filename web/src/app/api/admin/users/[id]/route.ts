import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { updateUserByAdmin } from "@/lib/accounts/admin.mjs";
import { publicUser } from "@/lib/accounts/users.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { bad, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// Admin changes to one user: grant or remove the company plan, set the
// monthly cap, enable or disable the account.
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (multiUserOff()) return notEnabled();
  const admin = currentAccount();
  if (admin?.role !== "admin") return bad("Administrator only.", 403);
  const { id } = await ctx.params;
  const body = await readJsonObject<{ plan?: unknown; monthlyCapUsd?: unknown; status?: unknown }>(req);
  if (!body) return bad("Invalid request.");
  const result = updateUserByAdmin(accountsDb(), { actorId: admin.id, userId: id, changes: body });
  if (!result.ok) return bad(result.error, result.status);
  // publicUser: never send the password hash or other internal columns back.
  return NextResponse.json({ ok: true, user: publicUser(result.user) });
}
