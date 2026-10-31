import fs from "node:fs";
import { cleanList, profileFormValues, profilePatchError } from "@/lib/profile-patch.mjs";
import path from "node:path";
import * as yaml from "js-yaml";
import { backupDir, careerOpsRoot } from "@/lib/career-ops";
import { atomicWriteWithBackup } from "@/lib/core/safe-write";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { isMapping } from "@/lib/portals-config.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Merge-safe writer for config/profile.yml (a USER-LAYER file — DATA_CONTRACT:
// never clobber the user's archetypes/narrative/proof-points). On first create we
// seed from config/profile.example.yml; on an existing file we deep-merge ONLY the
// proposed keys, write atomically (temp + rename), and only ever via the confirm-
// gated setProfile action. The web orchestrates the real file — no parallel store.

type ProfilePatch = {
  name?: string;
  email?: string;
  location?: string;
  roles?: string[];
  compMin?: number;
  compMax?: number;
  currency?: string;
  remote?: string;
  compFloor?: number;
  authorizedIn?: string[];
  needsSponsorship?: boolean;
  dealbreakers?: string[];
};

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Deep-merge src onto dst (objects recurse; arrays/scalars replace). Non-mutating. */
function deepMerge(dst: unknown, src: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = isObj(dst) ? { ...dst } : {};
  for (const [k, v] of Object.entries(src)) {
    out[k] = isObj(v) ? deepMerge(out[k], v) : v;
  }
  return out;
}

function patchToProfile(p: ProfilePatch): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const candidate: Record<string, unknown> = {};
  if (p.name) candidate.full_name = p.name;
  if (p.email) candidate.email = p.email;
  if (p.location) candidate.location = p.location;
  if (Object.keys(candidate).length) out.candidate = candidate;
  if (p.roles?.length) out.target_roles = { primary: p.roles.slice(0, 6) };
  const comp: Record<string, unknown> = {};
  if (p.compMin && p.compMax) comp.target_range = `${p.compMin}-${p.compMax}`;
  if (p.currency) comp.currency = p.currency;
  if (p.remote) comp.location_flexibility = p.remote;
  // The walk-away number the evaluation's dealbreaker gate reads (modes/oferta.md).
  if (p.compFloor) comp.minimum = p.compFloor;
  if (Object.keys(comp).length) out.compensation = comp;
  // Work rights the evaluation checks each posting against (Block A).
  const location: Record<string, unknown> = {};
  if (p.authorizedIn) location.authorized_in = cleanList(p.authorizedIn);
  if (typeof p.needsSponsorship === "boolean") location.needs_sponsorship = p.needsSponsorship;
  if (Object.keys(location).length) out.location = location;
  // Hard rules: a posting that breaks one is stopped before it's evaluated.
  if (p.dealbreakers) out.dealbreakers = cleanList(p.dealbreakers);
  // seniority intentionally not written (no canonical home in profile.yml);
  // archetypes/narrative live in modes/_profile.md — this writer never touches them.
  return out;
}

/** The current profile, as the profile form shows it. */
export function GET() {
  const file = getProfilePath(careerOpsRoot());
  if (!fs.existsSync(file)) return Response.json({ exists: false, ...profileFormValues(null) });
  try {
    const parsed = yaml.load(fs.readFileSync(file, "utf8"));
    return Response.json({ exists: true, ...profileFormValues(isMapping(parsed) ? (parsed as Record<string, unknown>) : null) });
  } catch {
    return Response.json({ error: "config/profile.yml isn't valid YAML, so it can't be shown here." }, { status: 409 });
  }
}

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  const error = profilePatchError(payload);
  if (error) return Response.json({ error }, { status: 400 });
  const proposed = patchToProfile(payload as ProfilePatch);
  if (Object.keys(proposed).length === 0) return Response.json({ error: "nothing to write" }, { status: 400 });

  const root = careerOpsRoot();
  const file = getProfilePath(root);
  let base: Record<string, unknown> = {};
  let seeded = false;
  // DATA-LOSS GUARD (maintainer, bug-class #649/#704/#920/#958): distinguish
  // "no profile yet" (safe to seed from the example) from "profile EXISTS but is
  // malformed" (NEVER overwrite — that would silently destroy the user's data).
  if (!fs.existsSync(file)) {
    try {
      base = (yaml.load(fs.readFileSync(path.join(root, "config", "profile.example.yml"), "utf8")) as Record<string, unknown>) || {};
      seeded = Object.keys(base).length > 0;
    } catch {
      base = {};
    }
  } else {
    let parsed: unknown;
    try {
      parsed = yaml.load(fs.readFileSync(file, "utf8"));
    } catch {
      return Response.json({ error: "config/profile.yml exists but is not valid YAML — refusing to overwrite it." }, { status: 409 });
    }
    // Valid YAML can still be a list, scalar, or null. Treating those as an
    // empty profile would discard the existing document on this partial write.
    if (!isMapping(parsed)) {
      return Response.json({ error: "config/profile.yml must contain named settings, not a list or single value. Refusing to overwrite it." }, { status: 409 });
    }
    base = parsed as Record<string, unknown>;
  }

  const merged = deepMerge(base, proposed);
  try {
    // Back up the prior profile before the first normalized write (yaml.dump
    // reformats — comments are not preserved; the .bak is the safety net).
    atomicWriteWithBackup(file, yaml.dump(merged, { lineWidth: 100, noRefs: true }), { backupDir: backupDir() });
  } catch (e) {
    // Sliced like every other route that can surface a raw fs error (e.g.
    // apply/session, apply/fill) — an ENOENT/EACCES message typically embeds
    // the full absolute server path, which doesn't belong in a response body.
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 200) : "write failed" }, { status: 500 });
  }
  return Response.json({ ok: true, seeded });
}
