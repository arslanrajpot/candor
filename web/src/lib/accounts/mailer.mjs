// Account emails (verification, password reset).
//
// Transports, first configured wins:
//   1. Brevo's HTTP API   (CANDOR_BREVO_API_KEY + CANDOR_MAIL_FROM)
//   2. Resend's HTTP API  (CANDOR_RESEND_API_KEY + CANDOR_MAIL_FROM)
//   3. Gmail SMTP         (CANDOR_SMTP_USER / CANDOR_SMTP_PASS, or ROLESCORE_SMTP_*)
// HTTP APIs come first because Render's free plan blocks outbound SMTP
// (ports 25, 465 and 587), so SMTP only works on paid or other hosts. When
// nothing is configured, or sending fails, the link is written to the server
// log so the administrator can still finish signing up.
import nodemailer from "nodemailer";
import { BRAND_NAME } from "./brand.mjs";
import { adminEmails } from "./config.mjs";

let transporter;

function smtpUser(env = process.env) {
  return env.CANDOR_SMTP_USER || env.ROLESCORE_SMTP_USER || "";
}

function getTransporter() {
  if (transporter !== undefined) return transporter;
  const user = smtpUser();
  const pass = process.env.CANDOR_SMTP_PASS || process.env.ROLESCORE_SMTP_PASS;
  transporter = user && pass ? nodemailer.createTransport({ service: "gmail", auth: { user, pass }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 }) : null;
  return transporter;
}

function httpProvider(env = process.env) {
  const from = String(env.CANDOR_MAIL_FROM || "").trim();
  if (env.CANDOR_BREVO_API_KEY && from) return { kind: "brevo", key: env.CANDOR_BREVO_API_KEY, from };
  if (env.CANDOR_RESEND_API_KEY && from) return { kind: "resend", key: env.CANDOR_RESEND_API_KEY, from };
  return null;
}

export function isEmailConfigured() {
  return Boolean(httpProvider() || getTransporter());
}

/** Send through Brevo's or Resend's HTTP API. Exported for tests. */
export async function sendViaHttp(provider, { to, subject, text, html }, fetchImpl = fetch) {
  const fromName = BRAND_NAME;
  const req =
    provider.kind === "brevo"
      ? {
          url: "https://api.brevo.com/v3/smtp/email",
          headers: { "api-key": provider.key, "content-type": "application/json", accept: "application/json" },
          body: { sender: { name: fromName, email: provider.from }, to: [{ email: to }], subject, textContent: text, htmlContent: html },
        }
      : {
          url: "https://api.resend.com/emails",
          headers: { Authorization: `Bearer ${provider.key}`, "content-type": "application/json" },
          body: { from: `${fromName} <${provider.from}>`, to: [to], subject, text, html },
        };
  const res = await fetchImpl(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`${provider.kind} refused the email (status ${res.status}): ${detail}`);
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * The link as it may appear in the server log. Whoever can read the log could
 * otherwise use a reset link to take over the account, so the full link is
 * logged only for an administrator's own address (the lock-out escape hatch:
 * the owner can always confirm or reset their own account from the log); for
 * everyone else the token is cut short.
 */
export function loggableLink(to, link, env = process.env) {
  if (adminEmails(env).has(String(to).trim().toLowerCase())) return link;
  // Local testing only (the end-to-end test reads links from the log): never set it on a real host.
  if (env.CANDOR_LOG_EMAIL_LINKS === "1") return link;
  return String(link).replace(/([?&]token=)([^&#]{6})[^&#]*/i, "$1$2…(redacted)");
}

async function send(to, subject, intro, link, footer) {
  const text = `${intro}\n\n${link}\n\n${footer}`;
  const html = `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p style="color:#666">${escapeHtml(footer)}</p>`;
  const http = httpProvider();
  const t = http ? null : getTransporter();
  if (!http && !t) {
    console.warn(`[accounts] email is not configured — "${subject}" for ${to} was NOT emailed. Link:\n  ${loggableLink(to, link)}`);
    return { sent: false };
  }
  try {
    if (http) {
      await sendViaHttp(http, { to, subject, text, html });
    } else {
      const from = process.env.CANDOR_SMTP_FROM || smtpUser();
      await t.sendMail({ from: `${BRAND_NAME} <${from}>`, to, subject, text, html });
    }
    return { sent: true };
  } catch (err) {
    // Log the link too (in full for the administrator only), so a misconfigured
    // mailer can't lock the owner out.
    console.error(`[accounts] sending "${subject}" to ${to} failed: ${err?.message}. Link:\n  ${loggableLink(to, link)}`);
    throw err;
  }
}

export function sendVerificationEmail(to, link) {
  return send(
    to,
    `Confirm your ${BRAND_NAME} email`,
    `Welcome to ${BRAND_NAME}. Confirm your email address to finish creating your account:`,
    link,
    "This link expires in 24 hours. If you didn't sign up, you can ignore this email.",
  );
}

export function sendPasswordResetEmail(to, link) {
  return send(
    to,
    `Reset your ${BRAND_NAME} password`,
    "Someone asked to reset the password for this account. Choose a new password here:",
    link,
    "This link expires in 30 minutes and works once. If it wasn't you, ignore this email: your password stays the same.",
  );
}
