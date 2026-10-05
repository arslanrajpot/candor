// Readiness: is this instance actually able to serve signed-in users? /api/health
// only says the server is up; on Render the data arrives a few seconds later
// (scripts/render-start.sh's first clone and overlay) and the accounts
// database has to open. Pure: the route passes its env and a database check.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isMultiUser } from "./accounts/config.mjs";

/**
 * @param {{ env?: Record<string, string | undefined>, accountsOpen?: () => boolean }} opts
 * @returns {{ ready: boolean, data: boolean, accounts: boolean }}
 */
export function readiness({ env = process.env, accountsOpen = () => true } = {}) {
  const stateDir = String(env.CANDOR_SYNC_STATE_DIR ?? "").trim();
  // Not started by render-start.sh (a local install): the data is already on disk.
  const data = stateDir ? existsSync(join(stateDir, "initial-sync-done")) : true;
  let accounts = true;
  if (isMultiUser(env)) {
    try {
      accounts = accountsOpen() === true;
    } catch {
      accounts = false;
    }
  }
  return { ready: data && accounts, data, accounts };
}

/** The sync loop's status file (state, lastOkAt, lastError…), or null. For admins only. */
export function syncStatus(env = process.env) {
  const stateDir = String(env.CANDOR_SYNC_STATE_DIR ?? "").trim();
  if (!stateDir) return null;
  try {
    return JSON.parse(readFileSync(join(stateDir, "sync-status.json"), "utf8"));
  } catch {
    return null;
  }
}
