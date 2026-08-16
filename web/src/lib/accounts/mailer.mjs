// Account emails (verification, password reset). Gmail SMTP, same transport as
// RoleScore's mailer; CANDOR_SMTP_* first, falling back to the ROLESCORE_SMTP_*
// values an install may already have. Without SMTP configured the link is
// logged on the server instead of sent, so local development still works.
import nodemailer from "nodemailer";
import { BRAND_NAME } from "./brand.mjs";

let transporter;

function smtpUser(env = process.env) {
  return env.CANDOR_SMTP_USER || env.ROLESCORE_SMTP_USER || "";
}

function getTransporter() {
  if (transporter !== undefined) return transporter;
  const user = smtpUser();
  const pass = process.env.CANDOR_SMTP_PASS || process.env.ROLESCORE_SMTP_PASS;
  transporter = user && pass ? nodemailer.createTransport({ service: "gmail", auth: { user, pass } }) : null;
  return transporter;
}

export function isEmailConfigured() {
  return Boolean(getTransporter());
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function send(to, subject, intro, link, footer) {
  const t = getTransporter();
  if (!t) {
    console.warn(`[accounts] SMTP is not configured — "${subject}" for ${to} was NOT emailed. Link:\n  ${link}`);
    return { sent: false };
  }
  const from = process.env.CANDOR_SMTP_FROM || smtpUser();
  await t.sendMail({
    from: `${BRAND_NAME} <${from}>`,
    to,
    subject,
    text: `${intro}\n\n${link}\n\n${footer}`,
    html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p style="color:#666">${escapeHtml(footer)}</p>`,
  });
  return { sent: true };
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
