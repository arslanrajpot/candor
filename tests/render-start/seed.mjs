import { DatabaseSync } from "node:sqlite";
import { copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";

// Seeds the fake candor-data repo (cwd) with the two databases. argv[2]: a scratch dir.
const scratch = join(process.argv[2], "rs-src.db");
const a = new DatabaseSync("data/candor-accounts.db");
a.exec("PRAGMA journal_mode=DELETE; CREATE TABLE users(email TEXT); INSERT INTO users VALUES ('saved@x.io')");
a.close();
// RoleScore: WAL mode, with a row that lives only in the -wal file (as the old file-copy sync pushed it).
const r = new DatabaseSync(scratch);
r.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE t(x)");
r.exec("PRAGMA wal_checkpoint(TRUNCATE)");
r.exec("INSERT INTO t VALUES (42)");
copyFileSync(scratch, "data/rolescore.db");
copyFileSync(`${scratch}-wal`, "data/rolescore.db-wal");
r.close();
rmSync(scratch, { force: true });
