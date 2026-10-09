// Run: node --experimental-strip-types --test tests/lib/access-provider.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { aiSetupHref, canVisit, effectiveCliId } from "../../src/lib/access.mjs";

const LOCAL = { multiUser: false, isAdmin: true, accountId: "" };
const ADMIN = { multiUser: true, isAdmin: true, accountId: "a" };
const USER = { multiUser: true, isAdmin: false, accountId: "u" };

test("a regular user can't be sent to admin-only pages", () => {
  for (const href of ["/explore?run=1", "/apply", "/portals", "/scheduled-scans", "/admin", "/explore#x"]) {
    assert.equal(canVisit(USER, href), false, href);
    assert.equal(canVisit(ADMIN, href), true, href);
    assert.equal(canVisit(LOCAL, href), true, href);
  }
  for (const href of ["/", "/pipeline?tab=ALL", "/cv", "/account"]) assert.equal(canVisit(USER, href), true, href);
});

test("AI is set up on AI access with accounts, Config locally", () => {
  assert.equal(aiSetupHref(USER), "/account");
  assert.equal(aiSetupHref(LOCAL), "/config");
});

test("with accounts an unset CLI means Claude, the engine the server runs", () => {
  assert.equal(effectiveCliId(USER, null), "claude");
  assert.equal(effectiveCliId(USER, "codex"), "codex");
  assert.equal(effectiveCliId(LOCAL, null), null);
});
