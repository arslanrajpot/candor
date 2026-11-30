// Tests for the sign-in gate's public-route list (src/lib/public-routes.mjs).
//
// Run:  node --test tests/lib/public-routes.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { isPublicPage, isPublicRoute } from "../../src/lib/public-routes.mjs";

test("health probe is reachable without signing in", () => {
  assert.equal(isPublicRoute("/api/health"), true);
});

test("health probe is an API route, not a bare page", () => {
  assert.equal(isPublicPage("/api/health"), false);
});

test("lookalike paths stay behind the gate", () => {
  assert.equal(isPublicRoute("/api/health/x"), false);
  assert.equal(isPublicRoute("/api/healthz"), false);
  assert.equal(isPublicRoute("/api/status"), false);
});

test("existing public routes are unchanged", () => {
  assert.equal(isPublicRoute("/welcome"), true);
  assert.equal(isPublicRoute("/dashboard-login"), true);
  assert.equal(isPublicRoute("/api/dashboard-session"), true);
  assert.equal(isPublicRoute("/pipeline"), false);
});
