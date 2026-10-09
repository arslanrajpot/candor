// With accounts on, a regular user who follows a link to an admin-only page is
// silently sent home by the proxy: a dead end. Every file outside the admin
// pages themselves that links to one must check access first (useAccess /
// canVisit from components/access-provider). This catches a new unguarded link.
// Run: node --test tests/lib/admin-links.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { relative } from "node:path";
import { listTree } from "../../../lib/walk-tree.mjs";
import { isAdminOnlyRoute } from "../../src/lib/accounts/routes.mjs";

const SRC = fileURLToPath(new URL("../../src", import.meta.url));
// Pages and components that only an admin ever sees.
const ADMIN_ONLY_FILES = /^(app\/(admin|apply|explore|portals|scheduled-scans|pipeline\/\[id\]\/apply)\/|components\/(explore|apply|portals|scheduled)|components\/(portals-view|apply-view|admin-users-view)\.tsx|lib\/nav-items\.ts|lib\/accounts\/)/;
// Guarded another way, with the reason.
const EXEMPT = new Map([
  // The "explore" action runs only through ctx.applyExplore, which the assistant
  // leaves undefined for a regular user (assistant-console.tsx buildCtx).
  ["app/actions/registry.ts", "guarded by ctx.applyExplore"],
]);
// A link target in source: href="/x", href={`/x…`}, push("/x"), push(`/x…`).
const LINK = /(?:href=|push\(|replace\()\{?\s*["'`](\/[a-z][a-z0-9/_-]*)/gi;

test("links to admin-only pages are guarded by an access check", () => {
  const offenders = [];
  for (const file of listTree(SRC, { match: /\.(tsx|ts)$/ })) {
    const rel = relative(SRC, file).split("\\").join("/");
    if (ADMIN_ONLY_FILES.test(rel) || EXEMPT.has(rel)) continue;
    const text = readFileSync(file, "utf8");
    const targets = [...text.matchAll(LINK)].map((m) => m[1]).filter((p) => isAdminOnlyRoute(p));
    if (targets.length && !/\buseAccess\(|\bcanVisit\(/.test(text)) offenders.push(`${rel}: ${[...new Set(targets)].join(", ")}`);
  }
  assert.deepEqual(offenders, []);
});
