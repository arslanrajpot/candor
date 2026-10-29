// Run: node --test tests/lib/hosted-schedule.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasDueJob, isHostedService, nextHostedCheck } from "../../src/lib/hosted-schedule.mjs";

const NOW = Date.parse("2026-10-26T10:30:00Z");

test("a job is due once its next run time has passed, and only if active", () => {
  assert.equal(hasDueJob({ jobs: [{ status: "active", nextRunAt: "2026-10-26T10:00:00Z" }] }, NOW), true);
  assert.equal(hasDueJob({ jobs: [{ status: "active", nextRunAt: "2026-10-26T11:00:00Z" }] }, NOW), false);
  assert.equal(hasDueJob({ jobs: [{ status: "paused", nextRunAt: "2026-10-26T10:00:00Z" }] }, NOW), false);
  assert.equal(hasDueJob({ jobs: [{ status: "active", startAt: "2026-10-25T09:00:00Z" }] }, NOW), true);
  assert.equal(hasDueJob(null, NOW), false);
  assert.equal(hasDueJob({ jobs: [{ status: "active", nextRunAt: "not a date" }] }, NOW), false);
});

test("the next hosted check is the coming :20 past the hour", () => {
  assert.equal(nextHostedCheck(new Date("2026-10-26T10:05:00Z")), "2026-10-26T10:20:00.000Z");
  assert.equal(nextHostedCheck(new Date("2026-10-26T10:30:00Z")), "2026-10-26T11:20:00.000Z");
});

test("the hosted service is the one render-start.sh started", () => {
  assert.equal(isHostedService({ CANDOR_SYNC_STATE_DIR: "/data/state" }), true);
  assert.equal(isHostedService({}), false);
});
