// Which data folder the current request may use.
//
// careerOpsRoot() (lib/career-ops.ts) is called synchronously from ~120 places
// that cannot await, so the signed-in user is read from Next's own
// request-scoped store, which holds the request's cookies synchronously for
// pages and route handlers alike. tests/lib/accounts-tenant.test.mjs pins the
// shape of that store against the installed Next version, so an upgrade that
// changes it fails the test suite instead of silently mis-routing data.
//
// FAIL CLOSED. In multi-user mode the owner's data root is returned only for
// a verified, active admin session. Anything else — no session, a bad or
// stale token, a disabled user, or code running outside any request — gets
// an empty "anonymous" folder, never the owner's data and never another
// user's. Nothing in the server process touches data outside a request (no
// timers or startup jobs), and the scheduled-jobs runner is a separate
// process that resolves the owner root itself.
import { existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { resolveCodeRoot } from "../core/code-root.mjs";
import { join } from "node:path";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external.js";
import { isMultiUser, sessionSecret, workspacesDir } from "./config.mjs";
import { accountsDbPath, openAccountsDb } from "./db.mjs";
import { ACCOUNT_SESSION_COOKIE, verifyAccountToken } from "./session.mjs";
import { getUserById } from "./users.mjs";

/** Directories every fresh workspace starts with (the user layer in DATA_CONTRACT.md). */
export const WORKSPACE_SCAFFOLD = [
  "config",
  "modes",
  "data",
  "data/offers",
  "data/outcomes",
  "reports",
  "jds",
  "output",
  "documents",
  "interview-prep",
  "batch/tracker-additions",
];

const USER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const perRequest = new WeakMap();
const provisioned = new Set();

export function workspaceRootFor(adminRoot, userId, env = process.env) {
  if (!USER_ID_RE.test(userId)) throw new Error("invalid user id");
  return join(workspacesDir(adminRoot, env), userId);
}

export function anonymousRoot(adminRoot, env = process.env) {
  return join(workspacesDir(adminRoot, env), "_anonymous");
}

// The user's own files in modes/ (DATA_CONTRACT.md, user layer). Every other
// entry there, and all of templates/, is the app's own instructions.
const USER_MODE_FILES = new Set(["_profile.md", "_custom.md", "_brief.md"]);

/**
 * Link the app's instruction files (modes/*, templates/) into a workspace.
 *
 * Agent prompts name them relative to the working directory ("Read
 * modes/pdf.md", "fill templates/cv-template.html"), and a user's agent runs
 * in the user's folder. Links rather than copies, so an app update reaches
 * every workspace; they point at files the run's own Linux user can read but
 * not write. Existing entries (a user's own file, an earlier link) are left alone.
 */
export function linkSystemFiles(root, codeRoot) {
  const link = (target, path) => {
    if (!existsSync(target)) return;
    try {
      lstatSync(path);
      return; // something is already there
    } catch {
      symlinkSync(target, path);
    }
  };
  const modes = join(codeRoot, "modes");
  if (existsSync(modes)) {
    for (const name of readdirSync(modes)) {
      if (!USER_MODE_FILES.has(name)) link(join(modes, name), join(root, "modes", name));
    }
  }
  link(join(codeRoot, "templates"), join(root, "templates"));
}

/** Create a workspace's folders (and system-file links) once per process. Idempotent. */
export function ensureWorkspace(root, { codeRoot = resolveCodeRoot(process.cwd(), process.env), linkSystem = true } = {}) {
  if (provisioned.has(root)) return root;
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const dir of WORKSPACE_SCAFFOLD) mkdirSync(join(root, dir), { recursive: true, mode: 0o700 });
  if (linkSystem) linkSystemFiles(root, codeRoot);
  provisioned.add(root);
  return root;
}

function requestCookie(store, name) {
  try {
    return store?.cookies?.get?.(name)?.value ?? null;
  } catch {
    return null;
  }
}

/** The request store when code runs inside a page render or route handler, else null. */
export function currentRequestStore() {
  const store = workUnitAsyncStorage.getStore();
  return store && (store.type === "request" || store.type === "private-cache") ? store : null;
}

/**
 * Resolve the tenant for a cookie value. Pure apart from the db read, so the
 * decision table is unit tested without a running Next server.
 * @returns {{kind: "owner"|"user"|"anonymous", root: string, user: object|null}}
 */
export function resolveTenant({ token, adminRoot, env = process.env, db }) {
  const anonymous = { kind: "anonymous", root: anonymousRoot(adminRoot, env), user: null };
  if (!token) return anonymous;
  let claims;
  try {
    claims = verifyAccountToken(token, sessionSecret(env));
  } catch {
    return anonymous; // no session secret configured: nobody is signed in
  }
  if (!claims) return anonymous;
  const handle = db ?? openAccountsDb(accountsDbPath(adminRoot, env));
  const user = getUserById(handle, claims.userId);
  if (!user || user.status !== "active" || user.session_version !== claims.sessionVersion || user.role !== claims.role) {
    return anonymous;
  }
  if (user.role === "admin") return { kind: "owner", root: adminRoot, user };
  return { kind: "user", root: workspaceRootFor(adminRoot, user.id, env), user };
}

/** The tenant already resolved for the current request, or null if careerOpsRoot() hasn't run yet. */
export function tenantForCurrentRequest() {
  const store = currentRequestStore();
  return store ? (perRequest.get(store) ?? null) : null;
}

/**
 * The current request's tenant (cached per request), or the owner when
 * multi-user mode is off.
 */
export function currentTenant(adminRoot, env = process.env) {
  if (!isMultiUser(env)) return { kind: "owner", root: adminRoot, user: null };
  const store = currentRequestStore();
  if (!store) {
    const anon = anonymousRoot(adminRoot, env);
    ensureWorkspace(anon, { linkSystem: false });
    return { kind: "anonymous", root: anon, user: null };
  }
  const cached = perRequest.get(store);
  if (cached) return cached;
  const tenant = resolveTenant({ token: requestCookie(store, ACCOUNT_SESSION_COOKIE), adminRoot, env });
  if (tenant.kind === "user") ensureWorkspace(tenant.root);
  else if (tenant.kind === "anonymous") ensureWorkspace(tenant.root, { linkSystem: false });
  perRequest.set(store, tenant);
  return tenant;
}
