// Pure helpers behind components/access-provider.tsx (kept here so tests and
// non-React code can use them).
import { isAdminOnlyRoute } from "./accounts/routes.mjs";

/**
 * @typedef {{ multiUser: boolean, isAdmin: boolean, accountId: string }} Access
 */

/** Whether this viewer may open `href` (path, with or without a query string or hash). */
export function canVisit(access, href) {
  if (!access.multiUser || access.isAdmin) return true;
  return !isAdminOnlyRoute(String(href).split(/[?#]/)[0]);
}

/** Where to set up the AI that runs evaluations: Config locally, AI access with accounts. */
export function aiSetupHref(access) {
  return access.multiUser ? "/account" : "/config";
}

export function aiSetupLabel(access) {
  return access.multiUser ? "AI access" : "Config";
}

/**
 * The CLI an AI action should ask for. With accounts the server always runs
 * Claude for a user (lib/accounts/server.ts authorizeAiRun), and users have no
 * Config page to pick one, so an empty choice means Claude rather than "none".
 */
export function effectiveCliId(access, saved) {
  return saved || (access.multiUser ? "claude" : null);
}
