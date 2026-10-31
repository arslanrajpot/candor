import { test } from "node:test";
import assert from "node:assert/strict";
import { formatRunWarnings } from "../../src/lib/run-warnings.mjs";

test("a warning that already starts with a sign gets exactly one", () => {
  const out = formatRunWarnings(["⚠️  No config/cv-facts.json — checks did not run.", "⚠ CV is 3 pages"]);
  assert.equal(out, "\n⚠️ No config/cv-facts.json — checks did not run.\n⚠️ CV is 3 pages\n");
  assert.doesNotMatch(out, /⚠️ ⚠/);
});

test("warnings start on a new line, so they never join the agent's VERDICT line", () => {
  assert.ok(formatRunWarnings(["plain warning"]).startsWith("\n⚠️ plain warning"));
});

test("no warnings (or only blank ones) print nothing", () => {
  assert.equal(formatRunWarnings([]), "");
  assert.equal(formatRunWarnings(["  ", "⚠️ "]), "");
});
