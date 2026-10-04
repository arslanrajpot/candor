// Stand-in for the dashboard in tests/render-start: holds the accounts
// database open (as the real server does) and adds a user every second,
// recording whether its database file was ever swapped out from under it.
import { DatabaseSync } from "node:sqlite";
import { statSync, writeFileSync } from "node:fs";
const path = process.env.APP + "/data/candor-accounts.db";
const db = new DatabaseSync(path);
db.exec("PRAGMA journal_mode=DELETE");
const inode = statSync(path).ino;
let i = 0;
setInterval(() => {
  db.prepare("INSERT INTO users VALUES (?)").run(`new${++i}@x.io`);
  const now = (() => { try { return statSync(path).ino; } catch { return -1; } })();
  writeFileSync(process.env.APP + "/../server-state.json", JSON.stringify({ inserted: i, inodeStable: now === inode, rows: db.prepare("select count(*) n from users").get().n }));
}, 1000);
