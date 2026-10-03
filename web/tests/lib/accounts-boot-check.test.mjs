// Run: node --test tests/lib/accounts-boot-check.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMultiUserEnv } from "../../src/lib/accounts/boot-check.mjs";

const GOOD = {
  CANDOR_MULTI_USER: "1",
  CANDOR_SESSION_SECRET: "s".repeat(64),
  CANDOR_ENCRYPTION_KEY: "k".repeat(44),
  CANDOR_ADMIN_EMAIL: "owner@example.com",
  CANDOR_PUBLIC_URL: "https://candor.example.com",
  CANDOR_BREVO_API_KEY: "xkeysib-1",
  CANDOR_MAIL_FROM: "owner@example.com",
};

test("nothing is checked when multi-user mode is off", () => {
  assert.deepEqual(checkMultiUserEnv({}), { errors: [], warnings: [] });
});

test("a complete configuration passes", () => {
  assert.deepEqual(checkMultiUserEnv(GOOD), { errors: [], warnings: [] });
});

test("a missing session secret or a non-https public URL stops the server", () => {
  assert.equal(checkMultiUserEnv({ ...GOOD, CANDOR_SESSION_SECRET: "short" }).errors.length, 1);
  assert.equal(checkMultiUserEnv({ ...GOOD, CANDOR_PUBLIC_URL: "http://candor.example.com" }).errors.length, 1);
  assert.equal(checkMultiUserEnv({ ...GOOD, CANDOR_PUBLIC_URL: "not a url" }).errors.length, 1);
  assert.equal(checkMultiUserEnv({ ...GOOD, CANDOR_PUBLIC_URL: "http://localhost:3300" }).errors.length, 0);
});

test("missing optional settings are warnings, not failures", () => {
  const r = checkMultiUserEnv({ CANDOR_MULTI_USER: "1", CANDOR_SESSION_SECRET: "s".repeat(64) });
  assert.deepEqual(r.errors, []);
  for (const name of ["CANDOR_ENCRYPTION_KEY", "CANDOR_ADMIN_EMAIL", "CANDOR_PUBLIC_URL", "email service"]) {
    assert.ok(r.warnings.some((w) => w.includes(name)), name);
  }
  assert.ok(checkMultiUserEnv({ ...GOOD, CANDOR_MAIL_FROM: "" }).warnings.some((w) => w.includes("CANDOR_MAIL_FROM")));
});
