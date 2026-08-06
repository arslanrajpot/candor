// Route policy for multi-user mode. Pure (no node/next imports) so the proxy
// and the tests share one definition.
//
// Regular users get the core of Candor in their own workspace: profile and
// CV, pipeline, evaluations, reports, tracker, follow-ups, analytics. The
// features below stay with the owner/admin: they either drive a real browser
// on the server (apply), run job-board scanners on a schedule, or are server
// administration. A 512 MB free-tier instance cannot run those for many
// users, and they act on the owner's own accounts.

/** Account pages and endpoints reachable without signing in. */
export const ACCOUNT_PUBLIC_PAGES = ["/sign-in", "/sign-up", "/verify-email", "/forgot-password", "/reset-password"];
export const ACCOUNT_PUBLIC_API = [
  "/api/account/signup",
  "/api/account/login",
  "/api/account/logout",
  "/api/account/verify",
  "/api/account/resend",
  "/api/account/forgot",
  "/api/account/reset",
];

const ADMIN_ONLY_PREFIXES = [
  "/admin",
  "/api/admin",
  "/apply",
  "/api/apply",
  "/explore",
  "/api/explore",
  "/portals",
  "/api/portals",
  "/scheduled-scans",
  "/api/scheduled-jobs",
  "/api/scheduler",
  "/api/doctor",
  "/api/dashboard-session",
  // The sidebar usage meter reads the server account's own Claude Code logs.
  "/api/usage",
];

function hasPrefix(pathname, prefix) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isAccountPublicRoute(pathname) {
  return ACCOUNT_PUBLIC_PAGES.includes(pathname) || ACCOUNT_PUBLIC_API.includes(pathname);
}

/** Routes only the admin may use in multi-user mode. */
export function isAdminOnlyRoute(pathname) {
  if (ADMIN_ONLY_PREFIXES.some((p) => hasPrefix(pathname, p))) return true;
  // The per-job browser apply flow: /pipeline/{id}/apply
  return /^\/pipeline\/[^/]+\/apply(\/|$)/.test(pathname);
}
