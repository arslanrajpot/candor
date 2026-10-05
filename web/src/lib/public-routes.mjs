// Routes that are reachable without signing in and that render WITHOUT the app
// shell (no sidebar, no data providers, no assistant). One list so the request
// gate (src/proxy.ts, edge runtime) and the shell (src/components/app-shell.tsx)
// can never disagree about what "public" means. Edge-safe: no node imports.

import { ACCOUNT_PUBLIC_PAGES, ACCOUNT_PUBLIC_API } from "./accounts/routes.mjs";

// The account pages (sign in, sign up, password reset…) only exist in
// multi-user mode, but listing them unconditionally is harmless: without the
// mode they render a "not enabled" notice and their API routes refuse.
const PUBLIC_PAGES = ["/welcome", "/dashboard-login", ...ACCOUNT_PUBLIC_PAGES];
const PUBLIC_API = ["/api/dashboard-session", "/api/health", "/api/ready", ...ACCOUNT_PUBLIC_API];
// Static files that hold nothing of anyone's: the site icon (shown on the
// sign-in page itself, so it can't sit behind sign-in) and the logo email
// providers fetch for the sender (public/bimi-logo.svg).
const PUBLIC_ASSETS = ["/icon.svg", "/bimi-logo.svg"];
// RoleScore is a separate, multi-tenant product living inside this codebase
// (its own per-user auth in lib/rolescore/session.mjs) — it must never sit
// behind career-ops's single shared dashboard password, and it renders its
// own UI rather than the career-ops sidebar shell. Prefix match: every page
// and API route under these roots is public to the career-ops gate.
const PUBLIC_PREFIXES = ["/rolescore", "/api/rolescore"];

function hasPublicPrefix(pathname) {
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Pages that render bare, outside the app shell. */
export function isPublicPage(pathname) {
  return PUBLIC_PAGES.includes(pathname) || hasPublicPrefix(pathname);
}

/** Pages and API routes the sign-in gate lets through. */
export function isPublicRoute(pathname) {
  return isPublicPage(pathname) || PUBLIC_API.includes(pathname) || PUBLIC_ASSETS.includes(pathname) || hasPublicPrefix(pathname);
}
