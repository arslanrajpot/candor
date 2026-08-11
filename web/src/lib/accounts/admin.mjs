// The admin's view and controls over accounts. Pure over a db handle.
import { companySpendThisMonth } from "./keys.mjs";
import { getUserById } from "./users.mjs";

export function listUsersForAdmin(db, now = new Date()) {
  const rows = db
    .prepare(
      `SELECT u.*, k.key_hint AS key_hint
       FROM users u LEFT JOIN api_keys k ON k.user_id = u.id
       ORDER BY (u.subscription_requested_at IS NULL), u.subscription_requested_at DESC, u.created_at DESC`,
    )
    .all();
  return rows.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    status: u.status,
    plan: u.plan,
    monthlyCapUsd: u.monthly_cap_usd,
    subscriptionRequestedAt: u.subscription_requested_at,
    hasOwnKey: Boolean(u.key_hint),
    spendThisMonthUsd: companySpendThisMonth(db, u.id, now),
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at,
  }));
}

/**
 * @returns {{ok: true, user: object} | {ok: false, status: number, error: string}}
 */
export function updateUserByAdmin(db, { actorId, userId, changes }) {
  const user = getUserById(db, userId);
  if (!user) return { ok: false, status: 404, error: "No such user." };
  if (user.role === "admin") return { ok: false, status: 400, error: "Administrator accounts can't be changed here." };

  const sets = [];
  const args = [];
  if (changes.plan !== undefined) {
    if (changes.plan !== "none" && changes.plan !== "company") return { ok: false, status: 400, error: "Plan must be none or company." };
    sets.push("plan = ?");
    args.push(changes.plan);
    // Granting clears the pending request; removing leaves history alone.
    if (changes.plan === "company") sets.push("subscription_requested_at = NULL");
  }
  if (changes.monthlyCapUsd !== undefined) {
    const cap = Number(changes.monthlyCapUsd);
    if (!Number.isFinite(cap) || cap < 0 || cap > 10_000) return { ok: false, status: 400, error: "Monthly cap must be between $0 and $10,000." };
    sets.push("monthly_cap_usd = ?");
    args.push(Math.round(cap * 100) / 100);
  }
  if (changes.status !== undefined) {
    if (changes.status !== "active" && changes.status !== "disabled") return { ok: false, status: 400, error: "Status must be active or disabled." };
    if (user.status === "unverified" && changes.status === "active") {
      return { ok: false, status: 400, error: "This user hasn't confirmed their email yet." };
    }
    if (userId === actorId) return { ok: false, status: 400, error: "You can't change your own status." };
    sets.push("status = ?");
    args.push(changes.status);
    // Disabling signs the user out everywhere.
    if (changes.status === "disabled") sets.push("session_version = session_version + 1");
  }
  if (sets.length === 0) return { ok: false, status: 400, error: "Nothing to change." };
  db.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).run(...args, userId);
  return { ok: true, user: getUserById(db, userId) };
}
