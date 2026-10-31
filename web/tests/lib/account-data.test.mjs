// Run: node --test tests/lib/account-data.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccountsDb } from "../../src/lib/accounts/db.mjs";
import { createUser, getUserById, markEmailVerified } from "../../src/lib/accounts/users.mjs";
import { deleteAccount, deleteBlocker, exportAccount, signOutEverywhere } from "../../src/lib/accounts/account-data.mjs";

function setup() {
  const base = mkdtempSync(join(tmpdir(), "account-data-"));
  const workspaces = join(base, "workspaces");
  const db = openAccountsDb(":memory:");
  const user = markEmailVerified(db, createUser(db, { email: "u@example.com", name: "U", password: "correct horse battery" }).id);
  const root = join(workspaces, user.id);
  mkdirSync(join(root, "data"), { recursive: true });
  mkdirSync(join(root, "output"), { recursive: true });
  mkdirSync(join(root, ".home"), { recursive: true });
  writeFileSync(join(root, "cv.md"), "# CV -- U\n");
  writeFileSync(join(root, "data/applications.md"), "| # |\n");
  writeFileSync(join(root, "output/cv.pdf"), Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]));
  writeFileSync(join(root, ".home/session.json"), "{}");
  // A link into the app's code, as every workspace has. A junction on Windows,
  // where creating a symlink needs rights a CI runner doesn't have.
  symlinkSync(join(base), join(root, "modes"), process.platform === "win32" ? "junction" : "dir");
  return { base, workspaces, db, user, root };
}

test("export holds the account and every workspace file, not the agent's files or code links", () => {
  const { user, root } = setup();
  const out = exportAccount({ user, root });
  assert.equal(out.account.email, "u@example.com");
  assert.equal(out.account.password_hash, undefined, "never the password hash");
  const paths = out.files.map((f) => f.path).sort();
  assert.deepEqual(paths, ["cv.md", "data/applications.md", "output/cv.pdf"]);
  assert.equal(out.files.find((f) => f.path === "cv.md").content, "# CV -- U\n");
  assert.equal(out.files.find((f) => f.path === "output/cv.pdf").encoding, "base64");
});

test("deleting removes the workspace and the account with its keys", () => {
  const { db, user, root, workspaces } = setup();
  db.prepare("INSERT INTO api_keys (user_id, encrypted_key, key_hint, created_at) VALUES (?, 'x', 'sk…', 'now')").run(user.id);
  deleteAccount({ db, user, root, workspacesDir: workspaces });
  assert.equal(existsSync(root), false);
  assert.equal(getUserById(db, user.id), null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ?").get(user.id).n, 0);
  assert.ok(existsSync(workspaces), "the workspaces folder itself stays");
});

test("delete refuses the administrator and anything outside the workspaces folder", () => {
  const { db, user, base, workspaces } = setup();
  assert.match(deleteBlocker({ ...user, role: "admin" }), /administrator/);
  assert.throws(() => deleteAccount({ db, user: { ...user, role: "admin" }, root: join(workspaces, user.id), workspacesDir: workspaces }));
  assert.throws(() => deleteAccount({ db, user, root: base, workspacesDir: workspaces }), /outside the workspaces folder/);
  assert.ok(existsSync(base));
  assert.ok(getUserById(db, user.id), "nothing deleted when refused");
});

test("signing out everywhere ends every existing session", () => {
  const { db, user } = setup();
  signOutEverywhere(db, user.id);
  assert.equal(getUserById(db, user.id).session_version, user.session_version + 1);
});
