import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { apiKeyInfo, apiKeyProblem, checkKeyWithAnthropic, deleteApiKey, saveApiKey } from "@/lib/accounts/keys.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// Save (or replace) the signed-in user's own Anthropic API key, after checking
// with Anthropic that it works. The key is stored encrypted and never sent back.
export async function PUT(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign-in required.", 401);
  const tooMany = limited(req, `api-key:${user.id}`, 10, HOUR);
  if (tooMany) return tooMany;
  const body = await readJsonObject<{ key?: unknown }>(req);
  const key = typeof body?.key === "string" ? body.key.trim() : "";
  const problem = apiKeyProblem(key);
  if (problem) return bad(problem);
  const check = await checkKeyWithAnthropic(key);
  if (!check.ok) return bad(check.message);
  const db = accountsDb();
  saveApiKey(db, user.id, key);
  return NextResponse.json({ ok: true, key: apiKeyInfo(db, user.id) });
}

export async function DELETE() {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign-in required.", 401);
  deleteApiKey(accountsDb(), user.id);
  return NextResponse.json({ ok: true });
}
