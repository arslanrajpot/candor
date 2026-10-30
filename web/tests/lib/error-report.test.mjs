// Run: node --test tests/lib/error-report.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { errorReportLine } from "../../src/lib/error-report.mjs";

test("an error report is one JSON line with what's needed to find it", () => {
  const err = Object.assign(new Error("tracker locked"), { digest: "123abc" });
  const line = errorReportLine(err, { path: "/api/status", method: "POST" }, { routePath: "/api/status", routeType: "route" }, new Date("2026-10-27T09:00:00Z"));
  assert.deepEqual(JSON.parse(line), {
    level: "error",
    at: "2026-10-27T09:00:00.000Z",
    method: "POST",
    path: "/api/status",
    route: "/api/status",
    routeType: "route",
    digest: "123abc",
    error: "Error",
    message: "tracker locked",
  });
  assert.equal(line.includes("\n"), false);
});

test("tokens in the query string and request headers never reach the log", () => {
  const line = errorReportLine(new Error("x"), { path: "/verify-email?token=SECRET123", method: "GET", headers: { cookie: "candor_session=abc" } }, {});
  assert.doesNotMatch(line, /SECRET123|candor_session/);
  assert.equal(JSON.parse(line).path, "/verify-email");
});
