// Run: node --experimental-strip-types --test tests/lib/account-access.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT_KEY, PERSONAL_KEYS, clearPersonalStorage, reconcileAccountStorage } from "../../src/lib/account-storage.mjs";

function memoryStorage(entries = {}) {
  const m = new Map(Object.entries(entries));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

test("signing out clears one person's work but keeps preferences", () => {
  const local = memoryStorage({ "career-ops:jobs": "[1]", "career-ops:chat": "[]", "career-ops:theme": "dark", "career-ops:config": "{}" });
  const session = memoryStorage({ "career-ops:shortlist": "[]" });
  clearPersonalStorage([local, session]);
  assert.equal(local.getItem("career-ops:jobs"), null);
  assert.equal(local.getItem("career-ops:chat"), null);
  assert.equal(session.getItem("career-ops:shortlist"), null);
  assert.equal(local.getItem("career-ops:theme"), "dark");
  assert.equal(local.getItem("career-ops:config"), "{}");
});

test("a different account on the same browser never sees the last one's history", () => {
  const local = memoryStorage({ [ACCOUNT_KEY]: "alice", "career-ops:jobs": "[alice's runs]" });
  assert.equal(reconcileAccountStorage("alice", [local]), false, "the same account keeps its history");
  assert.equal(local.getItem("career-ops:jobs"), "[alice's runs]");
  assert.equal(reconcileAccountStorage("bob", [local]), true);
  assert.equal(local.getItem("career-ops:jobs"), null);
  assert.equal(local.getItem(ACCOUNT_KEY), "bob");
});

test("history from before accounts existed isn't shown to whoever signs in first", () => {
  const local = memoryStorage({ "career-ops:jobs": "[old]" });
  assert.equal(reconcileAccountStorage("alice", [local]), true);
  assert.equal(local.getItem("career-ops:jobs"), null);
});

test("storage that throws never breaks the app", () => {
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.doesNotThrow(() => clearPersonalStorage([broken, null]));
  assert.equal(reconcileAccountStorage("alice", [broken]), false);
  assert.ok(PERSONAL_KEYS.includes("career-ops:jobs"));
});
