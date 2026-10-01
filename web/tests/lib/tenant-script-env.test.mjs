// With several accounts, every engine script must be told whose data folder to
// use (CAREER_OPS_ROOT); otherwise it falls back to the owner's files.
// Run: node --test tests/lib/tenant-script-env.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../lib/walk-tree.mjs";
import { missingTenantRoot } from "../../src/lib/pdf-render.mjs";

const MULTI = { CANDOR_MULTI_USER: "1" };

test("PDF scripts refuse to run for an account without its data folder", () => {
  assert.equal(missingTenantRoot(undefined, MULTI), true);
  assert.equal(missingTenantRoot({ PATH: "/bin" }, MULTI), true);
  assert.equal(missingTenantRoot({ CAREER_OPS_ROOT: "/app/workspaces/abc" }, MULTI), false);
  assert.equal(missingTenantRoot(undefined, {}), false, "a single-owner install is unaffected");
});

test("every call that starts a PDF script passes an env", () => {
  const offenders = [];
  for (const file of listTree(fileURLToPath(new URL("../../src", import.meta.url)), { match: /\.(ts|tsx|mjs)$/ })) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:markTrackerReady|spawnGeneratePdf)\(\{[^}]*\}\)/g)) {
      if (!/\benv\b/.test(m[0])) offenders.push(`${file}: ${m[0].slice(0, 80)}`);
    }
  }
  assert.deepEqual(offenders, []);
});
