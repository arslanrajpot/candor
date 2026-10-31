// The inbox reads what the scanner writes; their thresholds must agree.
// Run: node --test tests/lib/posting-presence-parity.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../../../lib/posting-presence.mjs";
import { CLOSED_AFTER, LIKELY_CLOSED_AFTER, presenceByUrl } from "../../src/lib/posting-presence.mjs";

test("the web and the scanner use the same thresholds", () => {
  assert.equal(LIKELY_CLOSED_AFTER, core.LIKELY_CLOSED_AFTER);
  assert.equal(CLOSED_AFTER, core.CLOSED_AFTER);
});

test("the inbox reads the scanner's file", () => {
  const s = core.emptyPresence();
  const tracked = new Set(["https://a/1", "https://a/2", "https://a/3"]);
  core.recordBoardFetch(s, { board: "b", listed: [...tracked], tracked, today: "2026-11-01" });
  for (let d = 2; d <= 3; d++) core.recordBoardFetch(s, { board: "b", listed: ["https://a/1", "https://a/3"], tracked, today: `2026-11-0${d}` });
  for (let d = 2; d <= 3; d++) core.recordBoardFetch(s, { board: "b", listed: ["https://a/1"], tracked, today: `2026-11-1${d}` });
  const status = presenceByUrl(JSON.stringify(s));
  assert.equal(status.get("https://a/1"), undefined);
  assert.equal(status.get("https://a/2"), "closed");
  assert.equal(status.get("https://a/3"), "likely-closed");
  assert.equal(presenceByUrl("not json").size, 0);
});
