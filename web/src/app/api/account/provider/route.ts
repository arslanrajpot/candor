import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import {
  deleteProviderSetting,
  keyProblem,
  providerChoices,
  providerInfo,
  resolveProvider,
  saveProviderSetting,
  savedKeyFor,
  testModel,
  updateProviderModel,
} from "@/lib/accounts/ai-providers.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The model a signed-in user picked for evaluations: which provider, which
// model, and their key for it (stored encrypted, never sent back).
export async function GET() {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign-in required.", 401);
  return NextResponse.json({ choices: providerChoices(user.role === "admin"), current: providerInfo(accountsDb(), user.id) });
}

export async function PUT(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign-in required.", 401);
  const tooMany = limited(req, `provider-save:${user.id}`, 20, HOUR);
  if (tooMany) return tooMany;

  const body = await readJsonObject<{ provider?: unknown; baseUrl?: unknown; key?: unknown; model?: unknown }>(req);
  if (!body) return bad("Invalid request.");
  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (!model || model.length > 200) return bad("Choose a model.");
  const resolved = resolveProvider({ provider: body.provider, baseUrl: body.baseUrl, isAdmin: user.role === "admin" });
  if (!resolved.ok) return bad(resolved.error);

  const db = accountsDb();
  const pasted = typeof body.key === "string" ? body.key.trim() : "";
  // Switching models on the same provider keeps the saved key.
  const saved = pasted ? null : savedKeyFor(db, user.id, resolved.provider, resolved.baseUrl);
  if (!pasted && !saved) return bad("Paste the provider's API key.");
  if (pasted) {
    const problem = keyProblem(pasted);
    if (problem) return bad(problem);
  }
  // A real, tiny request: proves the key works and the model answers.
  const test = await testModel({ baseUrl: resolved.baseUrl, key: pasted || saved, model });
  if (!test.ok) return bad(test.error);
  if (pasted) saveProviderSetting(db, user.id, { provider: resolved.provider, baseUrl: resolved.baseUrl, model, key: pasted });
  else updateProviderModel(db, user.id, model);
  return NextResponse.json({ ok: true, current: providerInfo(db, user.id), note: test.note ?? null });
}

export async function DELETE() {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign-in required.", 401);
  deleteProviderSetting(accountsDb(), user.id);
  return NextResponse.json({ ok: true });
}
