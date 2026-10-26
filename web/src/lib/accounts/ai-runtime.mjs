// How a signed-in user's AI run is allowed to start, and what it may touch.
//
// prepareAiRun() (async, called by the route before it starts work) decides
// whether the user may run AI at all and with which credentials: their own
// Anthropic key, or the company key through the local metering proxy (the
// agent only ever sees a one-run token). It also takes the single run slot:
// one user run at a time, which keeps a 512 MB instance alive and means no
// two users' agents are ever running side by side.
//
// tenantSpawn() (sync, called by spawnHeadlessCli for every agent launch)
// applies it: a clean environment holding none of the server's secrets, the
// user's own folder as home and data root, and — when the server runs as root,
// as it does in the hosted container — a dedicated Linux user per account, so
// the agent's file and shell tools can reach that user's folder and nothing
// else. An agent launch for a user that wasn't prepared is refused.
import { spawnSync } from "node:child_process";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { companyApiKey, isMultiUser } from "./config.mjs";
import { accountsDbPath, openAccountsDb } from "./db.mjs";
import { companySpendThisMonth, getApiKey, recordUsage } from "./keys.mjs";
import { endRun, ensureMeteringProxy, registerRun } from "./metering-proxy.mjs";
import { PROVIDERS, providerForRun } from "./ai-providers.mjs";
import { currentRequestStore, currentTenant, tenantForCurrentRequest } from "./tenant.mjs";
import { SECRET_NAME } from "./secret-env.mjs";

export class AiAccessError extends Error {
  constructor(message, { status = 402, code = "ai-access-required" } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const OS_UID_BASE = 20000;
// Run kinds that edit the shared job-board configuration (and get a shell): admin only.
const USER_BLOCKED_KINDS = new Set(["fix-portal"]);
const pending = new WeakMap();
let activeUserRuns = 0;

function maxUserRuns(env) {
  const n = Number(env.CANDOR_MAX_CONCURRENT_USER_RUNS);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

/** Runs currently holding a slot (for tests and the admin view). */
export function activeRunCount() {
  return activeUserRuns;
}

/**
 * Take one of the server's user-run slots, or null when they're all in use.
 * The slot is freed by release(): when the run's process ends, when the route
 * stops before starting one (abandon), or after a minute if neither happened.
 * "Started" means a child process exists (childAttached), not just that the
 * launch was claimed: a spawn that throws leaves no process to free it.
 */
export function claimRunSlot({ env = process.env, onRelease = () => {}, graceMs = 60_000 } = {}) {
  if (activeUserRuns >= maxUserRuns(env)) return null;
  activeUserRuns += 1;
  const slot = {
    spawned: false,
    childAttached: false,
    released: false,
    timer: null,
    release() {
      if (this.released) return;
      this.released = true;
      clearTimeout(this.timer);
      activeUserRuns -= 1;
      onRelease();
    },
    abandon() {
      if (!this.childAttached) this.release();
    },
  };
  slot.timer = setTimeout(() => slot.abandon(), graceMs);
  slot.timer.unref?.();
  return slot;
}

/**
 * Decide whether the current request may start an AI run. Returns null for the
 * owner (and whenever multi-user mode is off): owner runs are unchanged.
 */
export async function prepareAiRun({ adminRoot, kind = "", env = process.env }) {
  if (!isMultiUser(env)) return null;
  const tenant = currentTenant(adminRoot, env);
  if (tenant.kind === "anonymous") throw new AiAccessError("Sign in to run this.", { status: 401, code: "sign-in" });

  const db = openAccountsDb(accountsDbPath(adminRoot, env));
  // Evaluations can run on the model provider the user picked (a plain API
  // call, no tools); every other kind is an agent run on Claude.
  const provider = kind === "evaluate" && tenant.user ? providerForRun(db, tenant.user.id, env) : null;
  const providerEnv = provider
    ? {
        CANDOR_PROVIDER_BASE_URL: provider.baseUrl,
        CANDOR_PROVIDER_API_KEY: provider.key,
        CANDOR_PROVIDER_MODEL: provider.model,
        CANDOR_PROVIDER_LABEL: PROVIDERS[provider.provider]?.label ?? provider.provider,
      }
    : null;

  if (tenant.kind === "owner") {
    // The owner's runs are unchanged unless they picked a provider for evaluations.
    return provider ? { owner: true, cliId: "provider", env: providerEnv, release() {} } : null;
  }
  if (USER_BLOCKED_KINDS.has(kind)) {
    throw new AiAccessError("This action is available to the administrator only.", { status: 403, code: "admin-only" });
  }
  const user = tenant.user;
  let runEnv;
  let runToken = null;
  let cliId = "claude";

  if (providerEnv) {
    runEnv = providerEnv;
    cliId = "provider";
  } else {
    const ownKey = getApiKey(db, user.id, env);
    if (ownKey) {
      // Through the local proxy too: the agent gets a one-run token, never the
      // user's real key, so a prompt injected through a job posting can't read
      // the key out of the agent's environment. Usage is recorded as the
      // user's own (no cap).
      const { port } = await ensureMeteringProxy({ companyKey: companyApiKey(env) });
      runToken = registerRun({
        userId: user.id,
        capUsd: Infinity,
        spentUsd: 0,
        upstreamKey: ownKey,
        onUsage: ({ usage, costUsd }) =>
          recordUsage(db, {
            userId: user.id,
            source: "own",
            kind,
            inputTokens: (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0),
            outputTokens: usage.output_tokens || 0,
            costUsd,
          }),
      });
      runEnv = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: runToken };
    } else if (user.plan === "company") {
      const companyKey = companyApiKey(env);
      if (!companyKey) {
        throw new AiAccessError("The company plan isn't available right now. Add your own API key on the AI access page, or contact the administrator.", { code: "company-unavailable" });
      }
      const cap = Number(user.monthly_cap_usd) || 0;
      const spent = companySpendThisMonth(db, user.id);
      if (spent >= cap) {
        throw new AiAccessError(`You've used this month's $${cap.toFixed(2)} AI allowance. Add your own API key, or ask the administrator to raise your cap.`, { code: "cap-reached" });
      }
      const { port } = await ensureMeteringProxy({ companyKey });
      runToken = registerRun({
        userId: user.id,
        capUsd: cap,
        spentUsd: spent,
        onUsage: ({ usage, costUsd }) =>
          recordUsage(db, {
            userId: user.id,
            source: "company",
            kind,
            inputTokens: (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0),
            outputTokens: usage.output_tokens || 0,
            costUsd,
          }),
      });
      runEnv = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: runToken };
    } else {
      throw new AiAccessError(
        kind === "evaluate"
          ? "To run evaluations, choose a model provider (several have free tiers), add your Anthropic API key, or request the company plan, all on the AI access page."
          : "This needs Claude: add your Anthropic API key or request the company plan on the AI access page.",
      );
    }
  }

  const slot = claimRunSlot({ env, onRelease: () => runToken && endRun(runToken) });
  if (!slot) {
    if (runToken) endRun(runToken);
    throw new AiAccessError("Another AI run is in progress on the server. Please try again in a minute or two.", { status: 429, code: "busy" });
  }
  const launch = Object.assign(slot, { tenant, db, cliId, env: runEnv });
  const store = currentRequestStore();
  if (store) pending.set(store, launch);
  return launch;
}

// Only what a CLI agent needs to start. Everything else in the server's
// environment (session and encryption secrets, the data-repo token, the
// owner's Claude token, SMTP and company keys) stays out.
const PASS_THROUGH = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TERM", "NODE_ENV", "PLAYWRIGHT_BROWSERS_PATH", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"];

/** The environment a user's agent gets. Pure, for tests. */
export function tenantEnv({ root, runEnv, callerEnv = {}, serverEnv = process.env }) {
  const home = join(root, ".home");
  const env = {};
  for (const name of PASS_THROUGH) if (serverEnv[name] !== undefined) env[name] = serverEnv[name];
  // Settings the calling route added on purpose (not inherited), minus anything secret-looking.
  for (const [name, value] of Object.entries(callerEnv || {})) {
    if (value === undefined || serverEnv[name] === value || SECRET_NAME.test(name)) continue;
    env[name] = value;
  }
  return {
    ...env,
    HOME: home,
    TMPDIR: join(home, "tmp"),
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CAREER_OPS_ROOT: root,
    CAREER_OPS_DATA_DIR: root,
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ...runEnv,
  };
}

function osUserFor(db, user) {
  let uid = user.os_uid;
  if (!uid) {
    const row = db.prepare("SELECT MAX(os_uid) AS m FROM users").get();
    uid = Math.max(OS_UID_BASE, Number(row?.m ?? 0) + 1);
    db.prepare("UPDATE users SET os_uid = ? WHERE id = ? AND os_uid IS NULL").run(uid, user.id);
    uid = db.prepare("SELECT os_uid FROM users WHERE id = ?").get(user.id).os_uid;
  }
  const name = `cv${uid}`;
  // The container's /etc/passwd resets on every restart, so (re)create the account on demand.
  if (spawnSync("getent", ["passwd", String(uid)]).status !== 0) {
    spawnSync("groupadd", ["-g", String(uid), name]);
    const made = spawnSync("useradd", ["-M", "-u", String(uid), "-g", String(uid), "-s", "/usr/sbin/nologin", name]);
    if (made.status !== 0) throw new Error(`could not create an isolated user for this run: ${made.stderr}`);
  }
  return uid;
}

/**
 * Rewrite spawn options for the current request. Owner and single-user runs
 * pass through unchanged.
 * @returns {{options: object, onSpawn: ((child: any) => void) | null}}
 */
export function tenantSpawn(options, fencing, env = process.env) {
  if (!isMultiUser(env)) return { options, onSpawn: null };
  const tenant = tenantForCurrentRequest();
  if (tenant?.kind === "owner") return { options, onSpawn: null };
  const store = currentRequestStore();
  const launch = store ? pending.get(store) : null;
  if (!tenant || tenant.kind !== "user" || !launch || launch.spawned || launch.released) {
    throw new AiAccessError("This AI run wasn't authorised. Reload the page and try again.", { status: 403, code: "not-prepared" });
  }
  if (fencing?.cliId !== launch.cliId) {
    throw new AiAccessError("This run doesn't match what was authorised. Reload the page and try again.", { status: 400, code: "cli-not-allowed" });
  }

  const root = tenant.root;
  const childEnv = tenantEnv({ root, runEnv: launch.env, callerEnv: options?.env, serverEnv: env });
  for (const dir of [childEnv.HOME, childEnv.TMPDIR, childEnv.CLAUDE_CONFIG_DIR]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const next = { ...options, cwd: root, env: childEnv };

  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  if (isRoot && env.CANDOR_ISOLATE_RUNS !== "0") {
    const uid = osUserFor(launch.db, tenant.user);
    // Only this account may enter its folder; the workspaces folder can be passed
    // through but not listed, so one user can't discover another's folder name.
    chmodSync(dirname(root), 0o711);
    const owned = spawnSync("chown", ["-R", `${uid}:${uid}`, root]);
    if (owned.status !== 0) throw new Error(`could not hand the workspace to the run user: ${owned.stderr}`);
    chmodSync(root, 0o700);
    next.uid = uid;
    next.gid = uid;
  }

  launch.spawned = true;
  return {
    options: next,
    onSpawn(child) {
      // From here the child owns the slot: it is released when the run ends.
      launch.childAttached = true;
      const done = () => launch.release();
      child.once("close", done);
      child.once("error", done);
    },
  };
}
