// readScanDates parses scan-history.tsv (tens of MB on a long-running install)
// once per version of the file, not on every page load.
// Run: npm test -- tests/lib/scan-dates-cache.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import "../helpers/web-ts-alias-loader.mjs";

const skipTs = !process.features?.typescript && "this Node cannot import career-ops.ts (no type stripping)";
const { readScanDates } = skipTs ? {} : await import("@/lib/career-ops");

test("scan dates are parsed once per version of the file", { skip: skipTs }, () => {
  const root = mkdtempSync(join(tmpdir(), "co-scan-dates-"));
  mkdirSync(join(root, "data"), { recursive: true });
  const file = join(root, "data/scan-history.tsv");
  writeFileSync(file, "url\tfirst_seen\nhttps://a.test/1\t2026-10-01\n");
  const prev = process.env.CAREER_OPS_ROOT;
  process.env.CAREER_OPS_ROOT = root;
  try {
    const first = readScanDates();
    assert.equal(first.get("https://a.test/1"), "2026-10-01");
    assert.equal(readScanDates(), first, "unchanged file: the same parsed map, not a re-parse");
    appendFileSync(file, "https://a.test/2\t2026-10-02\n");
    const after = readScanDates();
    assert.notEqual(after, first, "a changed file is read again");
    assert.equal(after.get("https://a.test/2"), "2026-10-02");
  } finally {
    if (prev === undefined) delete process.env.CAREER_OPS_ROOT;
    else process.env.CAREER_OPS_ROOT = prev;
  }
});
