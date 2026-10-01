// Multi-user accounts: sessions, users, tenant resolution and route policy.
// Run: node --test tests/lib/accounts.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { isMultiUser, adminEmails, sessionSecret } from "../../src/lib/accounts/config.mjs";
import { createAccountToken, verifyAccountToken } from "../../src/lib/accounts/session.mjs";
import { openAccountsDb } from "../../src/lib/accounts/db.mjs";
import {
  checkCredentials,
  confirmEmail,
  consumeEmailToken,
  createUser,
  getUserById,
  issueEmailToken,
  markEmailVerified,
  setPassword,
} from "../../src/lib/accounts/users.mjs";
import { resolveTenant, workspaceRootFor, anonymousRoot, currentRequestStore } from "../../src/lib/accounts/tenant.mjs";
import { isAdminOnlyRoute, isAccountPublicRoute } from "../../src/lib/accounts/routes.mjs";
import { isPublicRoute } from "../../src/lib/public-routes.mjs";
import { passwordProblem } from "../../src/lib/accounts/passwords.mjs";

const SECRET = "x".repeat(40);
const ENV = { CANDOR_MULTI_USER: "1", CANDOR_SESSION_SECRET: SECRET, CANDOR_ADMIN_EMAIL: "Owner@Example.com" };
const ROOT = "/srv/owner";

// --- config ------------------------------------------------------------------

test("multi-user mode is off unless explicitly enabled", () => {
  assert.equal(isMultiUser({}), false);
  assert.equal(isMultiUser({ CANDOR_MULTI_USER: "0" }), false);
  assert.equal(isMultiUser({ CANDOR_MULTI_USER: "true" }), true);
});

test("admin emails are normalised", () => {
  assert.deepEqual([...adminEmails({ CANDOR_ADMIN_EMAIL: " A@x.io, b@Y.io " })], ["a@x.io", "b@y.io"]);
});

test("a short session secret is refused", () => {
  assert.throws(() => sessionSecret({ CANDOR_SESSION_SECRET: "short" }));
});

// --- session tokens ----------------------------------------------------------

test("a session token round-trips and expires", () => {
  const now = 1_000_000;
  const token = createAccountToken({ userId: "user_abc123", sessionVersion: 2, role: "user" }, SECRET, now, 60);
  assert.deepEqual(verifyAccountToken(token, SECRET, now + 1000), {
    userId: "user_abc123",
    sessionVersion: 2,
    role: "user",
    expiresAt: now + 60_000,
  });
  assert.equal(verifyAccountToken(token, SECRET, now + 61_000), null);
});

test("a tampered token or a token signed with another secret is rejected", () => {
  const token = createAccountToken({ userId: "user_abc123", sessionVersion: 1, role: "user" }, SECRET);
  assert.equal(verifyAccountToken(token.replace(".user.", ".admin."), SECRET), null);
  assert.equal(verifyAccountToken(token, "y".repeat(40)), null);
  assert.equal(verifyAccountToken("garbage", SECRET), null);
  assert.equal(verifyAccountToken(undefined, SECRET), null);
});

// --- users -------------------------------------------------------------------

function freshDb() {
  return openAccountsDb(":memory:");
}

test("signup creates an unverified user; the admin email gets the admin role", () => {
  const db = freshDb();
  const owner = createUser(db, { email: "owner@example.com", name: "Owner", password: "correct horse battery", adminEmails: adminEmails(ENV) });
  const user = createUser(db, { email: "Jane@Example.com", name: "Jane", password: "correct horse battery", adminEmails: adminEmails(ENV) });
  assert.equal(owner.role, "admin");
  assert.equal(user.role, "user");
  assert.equal(user.email, "jane@example.com");
  assert.equal(user.status, "unverified");
  assert.throws(() => createUser(db, { email: "JANE@example.com", name: "x", password: "correct horse battery" }));
});

test("credentials are checked against the stored hash", () => {
  const db = freshDb();
  createUser(db, { email: "a@example.com", name: "A", password: "correct horse battery" });
  assert.ok(checkCredentials(db, "A@example.com", "correct horse battery"));
  assert.equal(checkCredentials(db, "a@example.com", "wrong password!!"), null);
  assert.equal(checkCredentials(db, "nobody@example.com", "correct horse battery"), null);
});

test("email tokens work once, for their purpose, before they expire", () => {
  const db = freshDb();
  const user = createUser(db, { email: "a@example.com", name: "A", password: "correct horse battery" });
  const now = Date.now();
  const verify = issueEmailToken(db, user.id, "verify", now);
  assert.equal(consumeEmailToken(db, verify, "reset", now), null, "wrong purpose");
  assert.equal(consumeEmailToken(db, verify, "verify", now), user.id);
  assert.equal(consumeEmailToken(db, verify, "verify", now), null, "already used");

  const reset = issueEmailToken(db, user.id, "reset", now);
  assert.equal(consumeEmailToken(db, reset, "reset", now + 31 * 60 * 1000), null, "expired");

  const first = issueEmailToken(db, user.id, "reset", now);
  issueEmailToken(db, user.id, "reset", now);
  assert.equal(consumeEmailToken(db, first, "reset", now), null, "superseded by a newer link");
});

test("a password reset bumps the session version", () => {
  const db = freshDb();
  const user = createUser(db, { email: "a@example.com", name: "A", password: "correct horse battery" });
  const after = setPassword(db, user.id, "another long password");
  assert.equal(after.session_version, user.session_version + 1);
  assert.ok(checkCredentials(db, "a@example.com", "another long password"));
});

test("password rules", () => {
  assert.ok(passwordProblem("short"));
  assert.equal(passwordProblem("long enough pw"), null);
});

// --- tenant resolution (fail closed) ----------------------------------------

function tokenFor(user) {
  return createAccountToken({ userId: user.id, sessionVersion: user.session_version, role: user.role }, SECRET);
}

test("no token, a bad token or an unverified user get the empty anonymous folder", () => {
  const db = freshDb();
  const pending = createUser(db, { email: "p@example.com", name: "P", password: "correct horse battery" });
  const anon = anonymousRoot(ROOT, ENV);
  assert.equal(resolveTenant({ token: null, adminRoot: ROOT, env: ENV, db }).root, anon);
  assert.equal(resolveTenant({ token: "nope", adminRoot: ROOT, env: ENV, db }).root, anon);
  assert.equal(resolveTenant({ token: tokenFor(pending), adminRoot: ROOT, env: ENV, db }).root, anon);
});

test("an active user gets their own folder; the admin gets the owner root", () => {
  const db = freshDb();
  const admin = markEmailVerified(db, createUser(db, { email: "owner@example.com", name: "O", password: "correct horse battery", adminEmails: adminEmails(ENV) }).id);
  const user = markEmailVerified(db, createUser(db, { email: "u@example.com", name: "U", password: "correct horse battery" }).id);
  const forUser = resolveTenant({ token: tokenFor(user), adminRoot: ROOT, env: ENV, db });
  assert.equal(forUser.kind, "user");
  assert.equal(forUser.root, join(ROOT, "workspaces", user.id));
  assert.equal(forUser.root, workspaceRootFor(ROOT, user.id, ENV));
  assert.equal(resolveTenant({ token: tokenFor(admin), adminRoot: ROOT, env: ENV, db }).root, ROOT);
});

test("a revoked session (password reset) or a disabled user falls back to anonymous", () => {
  const db = freshDb();
  const user = markEmailVerified(db, createUser(db, { email: "u@example.com", name: "U", password: "correct horse battery" }).id);
  const oldToken = tokenFor(user);
  setPassword(db, user.id, "a brand new password");
  assert.equal(resolveTenant({ token: oldToken, adminRoot: ROOT, env: ENV, db }).kind, "anonymous");

  const fresh = getUserById(db, user.id);
  const token = tokenFor(fresh);
  db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(user.id);
  assert.equal(resolveTenant({ token, adminRoot: ROOT, env: ENV, db }).kind, "anonymous");
});

test("a user token claiming the admin role does not get the owner root", () => {
  const db = freshDb();
  const user = markEmailVerified(db, createUser(db, { email: "u@example.com", name: "U", password: "correct horse battery" }).id);
  const forged = createAccountToken({ userId: user.id, sessionVersion: user.session_version, role: "admin" }, SECRET);
  assert.equal(resolveTenant({ token: forged, adminRoot: ROOT, env: ENV, db }).kind, "anonymous");
});

test("outside a request there is no request store (so multi-user code fails closed)", () => {
  assert.equal(currentRequestStore(), null);
});

// --- route policy ------------------------------------------------------------

test("admin-only routes", () => {
  for (const p of ["/admin", "/api/admin/users", "/apply", "/api/apply/drive", "/portals", "/api/portals/verify", "/scheduled-scans", "/api/scheduler", "/api/doctor", "/explore", "/pipeline/12/apply"]) {
    assert.equal(isAdminOnlyRoute(p), true, p);
  }
  for (const p of ["/", "/pipeline", "/pipeline/12", "/pipeline/12/cv-studio", "/cv", "/api/run", "/api/pipeline", "/applyx"]) {
    assert.equal(isAdminOnlyRoute(p), false, p);
  }
});

test("account pages and endpoints are public", () => {
  for (const p of ["/sign-in", "/sign-up", "/verify-email", "/forgot-password", "/reset-password", "/api/account/login", "/api/account/signup"]) {
    assert.equal(isAccountPublicRoute(p), true, p);
    assert.equal(isPublicRoute(p), true, p);
  }
  assert.equal(isPublicRoute("/api/account/me"), false);
});

// --- confirming an email (pre-registration takeover) -----------------------------

test("confirming needs the link and a password chosen at sign-up", () => {
  const db = freshDb();
  const user = createUser(db, { email: "a@example.com", name: "A", password: "correct horse battery" });
  const link = issueEmailToken(db, user.id, "verify");
  assert.equal(confirmEmail(db, "not-a-real-token-at-all-xx", "correct horse battery").error, "invalid-token");
  assert.equal(confirmEmail(db, link, "wrong password!!").error, "wrong-password");
  const ok = confirmEmail(db, link, "correct horse battery");
  assert.equal(ok.user.status, "active");
  assert.equal(ok.user.session_version, 2, "confirming signs out any earlier session");
  assert.equal(confirmEmail(db, link, "correct horse battery").error, "invalid-token", "a link works once");
});

test("someone who registers your address first can't own the account", () => {
  const db = freshDb();
  // The attacker signs up first with the victim's address and their own password.
  const user = createUser(db, { email: "victim@example.com", name: "Mallory", password: "attacker password" });
  const attackerLink = issueEmailToken(db, user.id, "verify");
  // The victim signs up later: the form re-sends a link bound to the victim's password.
  const victimLink = issueEmailToken(db, user.id, "verify", Date.now(), { pendingPassword: "victim password 1" });
  // The attacker submits again, trying to cancel the victim's link.
  issueEmailToken(db, user.id, "verify", Date.now(), { pendingPassword: "attacker password" });

  // Only the inbox owner has any link; whichever one they click, their own password activates.
  const done = confirmEmail(db, attackerLink, "victim password 1");
  assert.equal(done.user.status, "active");
  assert.ok(checkCredentials(db, "victim@example.com", "victim password 1"));
  assert.equal(checkCredentials(db, "victim@example.com", "attacker password"), null, "the attacker's password never works");
  assert.equal(confirmEmail(db, victimLink, "victim password 1").error, "invalid-token", "every other open link is spent");
});

test("an unconfirmed account keeps at most five open links", () => {
  const db = freshDb();
  const user = createUser(db, { email: "a@example.com", name: "A", password: "correct horse battery" });
  const first = issueEmailToken(db, user.id, "verify");
  for (let i = 0; i < 5; i++) issueEmailToken(db, user.id, "verify", Date.now() + i + 1);
  const open = db.prepare("SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ? AND purpose = 'verify' AND used_at IS NULL").get(user.id).n;
  assert.equal(open, 5);
  assert.equal(confirmEmail(db, first, "correct horse battery").error, "invalid-token", "the oldest link was dropped");
});
