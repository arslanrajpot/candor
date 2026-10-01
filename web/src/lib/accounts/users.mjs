// User records and one-time email tokens. Every function takes the db handle
// explicitly so tests run against an in-memory database.
import { createHash, randomBytes } from "node:crypto";
import { hashAccountPassword, verifyAccountPassword } from "./passwords.mjs";

export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const nowIso = () => new Date().toISOString();
const newId = () => randomBytes(12).toString("base64url");
const hashToken = (token) => createHash("sha256").update(String(token)).digest("hex");

export function normalizeEmail(email) {
  return String(email ?? "").trim().toLowerCase();
}

export function isValidEmail(email) {
  const e = normalizeEmail(email);
  return e.length <= 254 && EMAIL_RE.test(e);
}

export function getUserById(db, id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) ?? null;
}

export function getUserByEmail(db, email) {
  return db.prepare("SELECT * FROM users WHERE email = ?").get(normalizeEmail(email)) ?? null;
}

/**
 * Creates an unverified user. The role is decided now (admin when the email is
 * listed in CANDOR_ADMIN_EMAIL) but only takes effect once the address is
 * verified: login requires status 'active'.
 */
export function createUser(db, { email, name, password, adminEmails = new Set() }) {
  const normalized = normalizeEmail(email);
  const id = newId();
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, normalized, String(name ?? "").trim().slice(0, 120), hashAccountPassword(password), adminEmails.has(normalized) ? "admin" : "user", nowIso());
  return getUserById(db, id);
}

/** How many confirmation links an unconfirmed account keeps open at once. */
export const MAX_OPEN_VERIFY_TOKENS = 5;

/**
 * Issue a one-time token. A reset link revokes the earlier unused reset links.
 * Confirmation links don't revoke each other (so a stranger re-submitting the
 * sign-up form can't cancel the owner's link); only the newest few are kept.
 * `pendingPassword` binds a sign-up's password to its confirmation link.
 */
export function issueEmailToken(db, userId, purpose, now = Date.now(), { pendingPassword } = {}) {
  const ttl = purpose === "reset" ? RESET_TOKEN_TTL_MS : VERIFY_TOKEN_TTL_MS;
  const token = randomBytes(32).toString("base64url");
  if (purpose === "verify") {
    db.prepare(
      `DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'verify' AND used_at IS NULL AND token_hash NOT IN (
         SELECT token_hash FROM email_tokens WHERE user_id = ? AND purpose = 'verify' AND used_at IS NULL
         ORDER BY expires_at DESC LIMIT ?)`,
    ).run(userId, userId, MAX_OPEN_VERIFY_TOKENS - 1);
  } else {
    db.prepare("DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL").run(userId, purpose);
  }
  db.prepare(
    "INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at, created_at, pending_password_hash) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(hashToken(token), userId, purpose, now + ttl, nowIso(), pendingPassword ? hashAccountPassword(pendingPassword) : null);
  return token;
}

/**
 * Confirm an email address. The link proves the inbox; the password proves the
 * person also chose one of the passwords this address was signed up with. Both
 * are needed, so someone who signs up with another person's address first can
 * never end up owning the account: they have no access to the inbox, and the
 * owner's own password is the one that gets activated.
 *
 * Returns { user } on success, or { error: "invalid-token" | "wrong-password" }.
 * A wrong password leaves the link usable.
 */
export function confirmEmail(db, token, password, now = Date.now()) {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return { error: "invalid-token" };
  const row = db.prepare("SELECT * FROM email_tokens WHERE token_hash = ?").get(hashToken(token));
  if (!row || row.purpose !== "verify" || row.used_at || row.expires_at <= now) return { error: "invalid-token" };
  const user = getUserById(db, row.user_id);
  if (!user || user.status !== "unverified") return { error: "invalid-token" };

  const open = db
    .prepare("SELECT pending_password_hash FROM email_tokens WHERE user_id = ? AND purpose = 'verify' AND used_at IS NULL AND expires_at > ? AND pending_password_hash IS NOT NULL")
    .all(user.id, now)
    .map((r) => r.pending_password_hash);
  const candidates = [user.password_hash, ...open];
  const match = typeof password === "string" && password.length <= 200 ? candidates.find((h) => verifyAccountPassword(password, h)) : undefined;
  if (!match) return { error: "wrong-password" };

  db.exec("BEGIN");
  try {
    db.prepare(
      "UPDATE users SET password_hash = ?, status = 'active', email_verified_at = ?, session_version = session_version + 1 WHERE id = ? AND status = 'unverified'",
    ).run(match, nowIso(), user.id);
    db.prepare("UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND purpose = 'verify' AND used_at IS NULL").run(nowIso(), user.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { user: getUserById(db, user.id) };
}

/** Consume a token. Returns the user id, or null when it is unknown, used, expired or for another purpose. */
export function consumeEmailToken(db, token, purpose, now = Date.now()) {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return null;
  const row = db.prepare("SELECT * FROM email_tokens WHERE token_hash = ?").get(hashToken(token));
  if (!row || row.purpose !== purpose || row.used_at || row.expires_at <= now) return null;
  const res = db
    .prepare("UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL")
    .run(nowIso(), row.token_hash);
  return res.changes === 1 ? row.user_id : null;
}

export function markEmailVerified(db, userId) {
  db.prepare(
    "UPDATE users SET status = 'active', email_verified_at = ? WHERE id = ? AND status = 'unverified'",
  ).run(nowIso(), userId);
  return getUserById(db, userId);
}

/** Set a new password and sign the user out everywhere. */
export function setPassword(db, userId, password) {
  db.prepare("UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?").run(
    hashAccountPassword(password),
    userId,
  );
  return getUserById(db, userId);
}

/**
 * Check credentials. Always runs one hash, even for an unknown email, so the
 * response time does not reveal whether an account exists.
 */
const DUMMY_HASH = hashAccountPassword(randomBytes(16).toString("hex"));
export function checkCredentials(db, email, password) {
  const user = getUserByEmail(db, email);
  const ok = verifyAccountPassword(password, user?.password_hash ?? DUMMY_HASH);
  return ok && user ? user : null;
}

export function recordLogin(db, userId) {
  db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(nowIso(), userId);
}

/** Fields safe to send to the browser. */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    plan: user.plan,
    monthlyCapUsd: user.monthly_cap_usd,
    subscriptionRequestedAt: user.subscription_requested_at,
    createdAt: user.created_at,
  };
}
