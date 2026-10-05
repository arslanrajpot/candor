// Run: node --test tests/lib/readiness.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readiness, syncStatus } from "../../src/lib/readiness.mjs";
import { isPublicRoute } from "../../src/lib/public-routes.mjs";

test("a local install is ready without a sync state folder", () => {
  assert.deepEqual(readiness({ env: {} }), { ready: true, data: true, accounts: true });
});

test("on Render it is ready only after the first sync", () => {
  const dir = mkdtempSync(join(tmpdir(), "ready-"));
  assert.equal(readiness({ env: { CANDOR_SYNC_STATE_DIR: dir } }).ready, false);
  writeFileSync(join(dir, "initial-sync-done"), "");
  assert.equal(readiness({ env: { CANDOR_SYNC_STATE_DIR: dir } }).ready, true);
});

test("with accounts, the database has to open", () => {
  const env = { CANDOR_MULTI_USER: "1" };
  assert.equal(readiness({ env, accountsOpen: () => true }).ready, true);
  const broken = readiness({ env, accountsOpen: () => { throw new Error("disk"); } });
  assert.deepEqual(broken, { ready: false, data: true, accounts: false });
});

test("sync status is read from the state folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "ready-"));
  assert.equal(syncStatus({ CANDOR_SYNC_STATE_DIR: dir }), null);
  writeFileSync(join(dir, "sync-status.json"), '{"state":"ok","lastError":"conflict"}');
  assert.equal(syncStatus({ CANDOR_SYNC_STATE_DIR: dir }).lastError, "conflict");
});

test("/api/ready is public; the sync status is not", () => {
  assert.equal(isPublicRoute("/api/ready"), true);
  assert.equal(isPublicRoute("/api/admin/sync-status"), false);
});

test("the site icon and email logo don't redirect to sign-in", () => {
  assert.equal(isPublicRoute("/icon.svg"), true);
  assert.equal(isPublicRoute("/bimi-logo.svg"), true);
  assert.equal(isPublicRoute("/icon.svg/../pipeline"), false);
});
