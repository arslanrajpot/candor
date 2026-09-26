import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { keyProblem, listModels, resolveProvider, savedKeyFor } from "@/lib/accounts/ai-providers.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { HOUR, bad, limited, multiUserOff, notEnabled } from "@/lib/accounts/http";

export const runtime = "nodejs";

// List the models a provider key can use (also checks the key). The key may be
// omitted to reuse the one already saved for the same provider.
export async function POST(req: NextRequest) {
  if (multiUserOff()) return notEnabled();
  const user = currentAccount();
  if (!user) return bad("Sign-in required.", 401);
  const tooMany = limited(req, `provider-models:${user.id}`, 30, HOUR);
  if (tooMany) return tooMany;

  const body = await readJsonObject<{ provider?: unknown; baseUrl?: unknown; key?: unknown }>(req);
  if (!body) return bad("Invalid request.");
  const resolved = resolveProvider({ provider: body.provider, baseUrl: body.baseUrl, isAdmin: user.role === "admin" });
  if (!resolved.ok) return bad(resolved.error);
  const pasted = typeof body.key === "string" ? body.key.trim() : "";
  const key = pasted || savedKeyFor(accountsDb(), user.id, resolved.provider, resolved.baseUrl);
  if (!key) return bad("Paste the provider's API key first.");
  if (pasted) {
    const problem = keyProblem(pasted);
    if (problem) return bad(problem);
  }
  const result = await listModels({ provider: resolved.provider, baseUrl: resolved.baseUrl, key });
  if (!result.ok) return bad(result.error);
  return NextResponse.json({ ok: true, models: result.models });
}
