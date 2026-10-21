// Run: node --experimental-strip-types --test tests/lib/safe-write-backups.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKUPS_KEPT, atomicWriteWithBackup } from "../../src/lib/core/safe-write.ts";

test("backups go to the backup folder and only the newest are kept", async () => {
  const root = mkdtempSync(join(tmpdir(), "backups-"));
  const cv = join(root, "cv.md");
  const dir = join(root, "data", "backups");
  writeFileSync(cv, "version 0");
  for (let i = 1; i <= BACKUPS_KEPT + 3; i++) {
    atomicWriteWithBackup(cv, `version ${i}`, { backupDir: dir });
    await new Promise((r) => setTimeout(r, 2)); // distinct timestamps
  }
  const kept = readdirSync(dir).filter((n) => n.startsWith("cv.md.bak-")).sort();
  assert.equal(kept.length, BACKUPS_KEPT);
  assert.equal(readFileSync(join(dir, kept.at(-1)), "utf8"), `version ${BACKUPS_KEPT + 2}`, "the newest backup is the previous version");
  assert.equal(readFileSync(cv, "utf8"), `version ${BACKUPS_KEPT + 3}`);
  assert.deepEqual(readdirSync(root).filter((n) => n.includes(".bak-")), [], "nothing left beside the file");
});
