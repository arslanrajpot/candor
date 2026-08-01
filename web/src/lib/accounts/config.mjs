// Multi-user ("SaaS") mode switches and settings. Everything here reads the
// environment on each call so tests can pass their own env object.
//
// Multi-user mode is OFF unless CANDOR_MULTI_USER is set, and every behaviour
// it adds is behind isMultiUser(): an install without the variable — every
// local install, and the hosted instance until its env vars are configured —
// keeps working exactly as before (single owner, optional password gate).

import { join } from "node:path";

const TRUE = new Set(["1", "true", "yes", "on"]);

export function isMultiUser(env = process.env) {
  return TRUE.has(String(env.CANDOR_MULTI_USER ?? "").trim().toLowerCase());
}

/** Emails that become admins once they verify their address. Comma or space separated. */
export function adminEmails(env = process.env) {
  return new Set(
    String(env.CANDOR_ADMIN_EMAIL ?? "")
      .split(/[\s,]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Contact address shown to users who want the admin-paid plan. */
export function adminContact(env = process.env) {
  return String(env.CANDOR_ADMIN_CONTACT ?? "").trim() || [...adminEmails(env)][0] || "";
}

export function sessionSecret(env = process.env) {
  const s = String(env.CANDOR_SESSION_SECRET ?? "").trim();
  if (s.length < 32) {
    throw new Error("CANDOR_SESSION_SECRET must be set to at least 32 characters (openssl rand -hex 32)");
  }
  return s;
}

/** Where per-user data folders live: inside the owner's data root, so the existing candor-data sync carries them. */
export function workspacesDir(adminRoot, env = process.env) {
  return String(env.CANDOR_WORKSPACES_DIR ?? "").trim() || join(adminRoot, "workspaces");
}

/** Public base URL for links in emails, e.g. https://candor.example.com */
export function publicBaseUrl(env = process.env) {
  return String(env.CANDOR_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
}

/** The company Anthropic key that pays for admin-granted plans, or "" when none is configured. */
export function companyApiKey(env = process.env) {
  return String(env.CANDOR_COMPANY_ANTHROPIC_API_KEY ?? "").trim();
}

/** Default monthly cap (USD) when the admin grants the company plan without choosing one. */
export function defaultMonthlyCapUsd(env = process.env) {
  const n = Number(env.CANDOR_DEFAULT_MONTHLY_CAP_USD);
  return Number.isFinite(n) && n > 0 ? n : 10;
}
