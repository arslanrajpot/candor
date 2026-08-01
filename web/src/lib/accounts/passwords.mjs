// Account password hashing. Same storage format as dashboard-password.mjs
// (`{N}:{r}:{p}:{saltHex}:{hashHex}`), verified by the same function, but with
// a lighter cost: N=131072 needs 128 MB per hash, and several sign-ins at once
// would exhaust a 512 MB free-tier instance. N=32768 (32 MB) is still well
// above OWASP's scrypt minimum (N=2^17 is their "high", 2^15 sits between).
import { randomBytes, scryptSync } from "node:crypto";
import { verifyPassword as verifyStored } from "../dashboard-password.mjs";

const KEY_LENGTH = 64;
const N = 32768;
const R = 8;
const P = 1;
const MAX_MEM = 64 * 1024 * 1024;

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;

export function hashAccountPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, { N, r: R, p: P, maxmem: MAX_MEM });
  return `${N}:${R}:${P}:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyAccountPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string" || !stored) return false;
  return verifyStored(password, stored);
}

/** Returns an error message, or null when the password is acceptable. */
export function passwordProblem(password) {
  if (typeof password !== "string") return "Enter a password.";
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  return null;
}
