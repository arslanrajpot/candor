// A user's own data: take a copy of everything (export), or remove the account
// and its workspace for good (delete). Both act on regular accounts only: the
// administrator's "workspace" is the owner's whole data folder, which must
// never be wiped from a settings page.

import { lstatSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { publicUser } from "./users.mjs";

// Not the user's data: the agent's own config/session files, and the links into
// the app's code that every workspace has.
const SKIP_DIRS = new Set([".home"]);
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

function isText(buf) {
  if (buf.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

/**
 * Everything in the account's workspace, plus the account record (no password
 * hash, no keys). Text files as text, others (PDFs) base64. Symlinks into the
 * app's code are skipped; so is anything over 10 MB.
 */
export function exportAccount({ user, root, now = new Date() }) {
  const files = [];
  const skipped = [];
  let total = 0;
  const walk = (dir) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      const rel = relative(root, full).split(sep).join("/");
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
        continue;
      }
      if (!stat.isFile()) continue;
      if (stat.size > MAX_FILE_BYTES || total + stat.size > MAX_TOTAL_BYTES) {
        skipped.push(rel);
        continue;
      }
      const buf = readFileSync(full);
      total += buf.length;
      files.push(isText(buf) ? { path: rel, encoding: "utf8", content: buf.toString("utf8") } : { path: rel, encoding: "base64", content: buf.toString("base64") });
    }
  };
  walk(root);
  return { format: "candor-export-1", exportedAt: now.toISOString(), account: publicUser(user), files, skipped };
}

/** Why this account can't delete itself here, or null when it can. */
export function deleteBlocker(user) {
  if (!user) return "Sign in first.";
  if (user.role === "admin") return "The administrator's account holds the service's own data and can't be deleted here.";
  return null;
}

/**
 * Delete the account and its workspace. The workspace must sit inside the
 * workspaces folder (checked on the real paths) so a bad root can never take
 * anything else with it. The database removes the account's keys, tokens,
 * usage and model settings with it (ON DELETE CASCADE).
 */
export function deleteAccount({ db, user, root, workspacesDir }) {
  const blocker = deleteBlocker(user);
  if (blocker) throw new Error(blocker);
  let realRoot = null;
  try {
    realRoot = realpathSync(root);
  } catch {
    realRoot = null; // no workspace on disk: nothing to remove there
  }
  if (realRoot) {
    const base = realpathSync(workspacesDir);
    if (!realRoot.startsWith(base + sep) || realRoot === base) throw new Error("refusing to delete a folder outside the workspaces folder");
    rmSync(realRoot, { recursive: true, force: true });
  }
  db.prepare("DELETE FROM users WHERE id = ? AND role = 'user'").run(user.id);
}

/** End every session of this account (other devices included) by bumping its session version. */
export function signOutEverywhere(db, userId) {
  db.prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").run(userId);
}
