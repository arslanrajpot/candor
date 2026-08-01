// Account session tokens: `{userId}.{sessionVersion}.{role}.{expiresAtMs}.{sig}`.
// HMAC-SHA256 with node:crypto, so it verifies synchronously — careerOpsRoot()
// resolves the signed-in user's data folder synchronously, deep inside code
// that cannot await. The proxy only checks the signature and expiry; the
// server additionally checks the user still exists, is active and that
// sessionVersion matches (bumped on password reset → signs out everywhere).
import { createHmac, timingSafeEqual } from "node:crypto";

export const ACCOUNT_SESSION_COOKIE = "candor_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ROLES = new Set(["admin", "user"]);

function sign(payload, secret) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createAccountToken({ userId, sessionVersion, role }, secret, now = Date.now(), maxAgeSeconds = SESSION_MAX_AGE_SECONDS) {
  if (!ID_RE.test(userId)) throw new Error("invalid user id");
  if (!ROLES.has(role)) throw new Error("invalid role");
  const payload = `${userId}.${Number(sessionVersion) | 0}.${role}.${now + maxAgeSeconds * 1000}`;
  return `${payload}.${sign(payload, secret)}`;
}

/** @returns {{userId: string, sessionVersion: number, role: "admin"|"user", expiresAt: number} | null} */
export function verifyAccountToken(token, secret, now = Date.now()) {
  if (typeof token !== "string" || token.length > 512) return null;
  const parts = token.split(".");
  if (parts.length !== 5) return null;
  const [userId, version, role, expires, sig] = parts;
  if (!ID_RE.test(userId) || !ROLES.has(role) || !/^\d+$/.test(version) || !/^\d+$/.test(expires)) return null;
  const expected = Buffer.from(sign(`${userId}.${version}.${role}.${expires}`, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const expiresAt = Number(expires);
  if (!(expiresAt > now)) return null;
  return { userId, sessionVersion: Number(version), role, expiresAt };
}
