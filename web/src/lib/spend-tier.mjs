// The profile's spend_tier (modes/_shared.md "Spend Tier") decides which model
// evaluates postings. The web run used to ignore it: the prompt told the agent
// to "read spend_tier", which it can't act on, and the CLI ran on whatever its
// default model was. The server now reads the tier and passes Claude Code's
// model alias, so cost and quality follow the user's choice.
//
// Aliases, not dated ids: Claude Code resolves "haiku"/"sonnet"/"opus" to the
// current model of each line, so this never names a retired model.

export const TIERS = ["economy", "standard", "premium"];
const CLAUDE_MODEL = { economy: "haiku", standard: "sonnet", premium: "opus" };

/** The tier in a parsed profile.yml; absent or unknown values mean "standard". */
export function spendTier(profile) {
  const t = String(profile?.spend_tier ?? "").trim().toLowerCase();
  return TIERS.includes(t) ? t : "standard";
}

/** Claude Code's --model value for a tier. */
export function claudeModelForTier(tier) {
  return CLAUDE_MODEL[tier] ?? CLAUDE_MODEL.standard;
}
