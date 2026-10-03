// Start-up check of the multi-user settings. Without it a missing secret shows
// up later and quietly: nobody can sign in (no session secret), saving a key
// fails (no encryption key), or no account ever becomes the administrator.
// Hard problems stop the server with a clear message; soft ones are warnings.
// Pure (takes the env), so server.mjs and the tests share it.

import { adminEmails, isMultiUser } from "./config.mjs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** @returns {{ errors: string[], warnings: string[] }} */
export function checkMultiUserEnv(env = process.env) {
  const errors = [];
  const warnings = [];
  if (!isMultiUser(env)) return { errors, warnings };

  if (String(env.CANDOR_SESSION_SECRET ?? "").trim().length < 32) {
    errors.push("CANDOR_SESSION_SECRET must be at least 32 characters (openssl rand -hex 32). Without it nobody can sign in.");
  }
  if (String(env.CANDOR_ENCRYPTION_KEY ?? "").trim().length < 32) {
    warnings.push("CANDOR_ENCRYPTION_KEY is missing or shorter than 32 characters: users can't save API keys until it is set (openssl rand -base64 32).");
  }
  const admins = [...adminEmails(env)];
  if (admins.length === 0) warnings.push("CANDOR_ADMIN_EMAIL is not set: no account can become the administrator.");
  for (const a of admins) if (!EMAIL_RE.test(a)) warnings.push(`CANDOR_ADMIN_EMAIL contains "${a}", which isn't an email address.`);

  const publicUrl = String(env.CANDOR_PUBLIC_URL ?? "").trim();
  if (!publicUrl) {
    warnings.push("CANDOR_PUBLIC_URL is not set: email links are built from the request's Host header.");
  } else {
    let url = null;
    try {
      url = new URL(publicUrl);
    } catch {
      /* reported below */
    }
    if (!url) errors.push(`CANDOR_PUBLIC_URL "${publicUrl}" isn't a valid URL (e.g. https://candor.example.com).`);
    else if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
      errors.push(`CANDOR_PUBLIC_URL must use https:// so email links aren't sent in the clear (got ${url.protocol}).`);
    }
  }

  const from = String(env.CANDOR_MAIL_FROM ?? "").trim();
  const httpMail = (env.CANDOR_BREVO_API_KEY || env.CANDOR_RESEND_API_KEY) && from;
  const smtp = (env.CANDOR_SMTP_USER || env.ROLESCORE_SMTP_USER) && (env.CANDOR_SMTP_PASS || env.ROLESCORE_SMTP_PASS);
  if ((env.CANDOR_BREVO_API_KEY || env.CANDOR_RESEND_API_KEY) && !from) {
    warnings.push("An email API key is set but CANDOR_MAIL_FROM is not: set it to the sender address you verified.");
  }
  if (!httpMail && !smtp) {
    warnings.push("No email service is configured (CANDOR_BREVO_API_KEY + CANDOR_MAIL_FROM): confirmation and reset links only go to the server log.");
  }
  return { errors, warnings };
}
