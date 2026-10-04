#!/usr/bin/env node
// sqlite-snapshot.mjs — copy a live SQLite database consistently.
//
//   node scripts/sqlite-snapshot.mjs <live.db> <snapshot.db>
//
// scripts/render-start.sh uses it to put the accounts and RoleScore databases
// into the candor-data sync. A plain file copy (rsync) of a database the server
// is writing can catch it half-written, and copying a snapshot back over the
// live file swaps it out from under the server's open connection, so every
// later write lands in a deleted file. VACUUM INTO reads a consistent snapshot
// through SQLite itself (including anything still in a -wal file) and the live
// file is never replaced.
//
// The snapshot is written beside the target and renamed into place, and only
// when its bytes differ from the existing one: VACUUM INTO is deterministic,
// so an unchanged database produces no git change and no commit.
//
// Exit codes: 0 written or unchanged (stdout says which), 1 failure.
import { existsSync, readFileSync, renameSync, rmSync, mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [live, target] = process.argv.slice(2);
if (!live || !target) {
  console.error("usage: node scripts/sqlite-snapshot.mjs <live.db> <snapshot.db>");
  process.exit(1);
}
if (!existsSync(live)) {
  console.error(`sqlite-snapshot: ${live} does not exist`);
  process.exit(1);
}

const tmp = `${target}.snapshot-${process.pid}.tmp`;
try {
  mkdirSync(dirname(target), { recursive: true });
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(live, { readOnly: true });
  db.exec("PRAGMA busy_timeout = 5000");
  db.prepare("VACUUM INTO ?").run(tmp);
  db.close();
  chmodSync(tmp, 0o600);
  if (existsSync(target) && readFileSync(target).equals(readFileSync(tmp))) {
    rmSync(tmp, { force: true });
    console.log("unchanged");
  } else {
    renameSync(tmp, target);
    console.log("written");
  }
} catch (err) {
  rmSync(tmp, { force: true });
  console.error(`sqlite-snapshot: ${err?.message || err}`);
  process.exit(1);
}
