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

/** Issue a one-time token. Earlier unused tokens of the same purpose are revoked. */
export function issueEmailToken(db, userId, purpose, now = Date.now()) {
  const ttl = purpose === "reset" ? RESET_TOKEN_TTL_MS : VERIFY_TOKEN_TTL_MS;
  const token = randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL").run(userId, purpose);
  db.prepare(
    "INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(hashToken(token), userId, purpose, now + ttl, nowIso());
  return token;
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
