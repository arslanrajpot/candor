// How a user gets to run AI work, in one place for the UI and the run gate.
//   admin    — the owner: runs as today (their own Claude setup on the server)
//   own key  — the user saved their own Anthropic API key
//   company  — the admin granted the company plan (company key, monthly cap)
//   none     — no AI access yet: everything else works, AI runs are refused

/**
 * @param {{role: string, plan: string}} user
 * @param {boolean} hasOwnKey
 * @returns {"admin"|"own-key"|"company"|"none"}
 */
export function aiAccessOf(user, hasOwnKey) {
  if (!user) return "none";
  if (user.role === "admin") return "admin";
  if (hasOwnKey) return "own-key";
  if (user.plan === "company") return "company";
  return "none";
}

export function planLabel(user, hasOwnKey) {
  switch (aiAccessOf(user, hasOwnKey)) {
    case "admin":
      return "Administrator";
    case "own-key":
      return "Your own API key";
    case "company":
      return "Company plan";
    default:
      return user?.plan === "company" ? "Company plan" : "Free account";
  }
}
