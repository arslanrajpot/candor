// The evaluation mode stops on purpose at a few gates and ends its output with
// one line (modes/_shared.md "Unattended runs"):
//   needs_confirmation: {gate} {detail} - {resume}
// Those are correct outcomes, not failures. Before this, the web said "This
// evaluation didn't produce a report… re-run it", which reads like a bug and
// invites a paid re-run that stops at the same gate. Each gate now gets its own
// message, and the two the user can overrule (their own blacklist or
// dealbreaker) offer "Evaluate anyway", which re-runs with that decision in the
// prompt, the way the mode says a gate is resolved.

const LINE = /^\s*(?:status:\s*)?needs_confirmation:\s*([a-z_]+)\b[ \t]*(.*)$/gim;

/** The last gate line in the agent's output, or null. */
export function parseGate(text) {
  let found = null;
  for (const m of String(text ?? "").matchAll(LINE)) found = m;
  if (!found) return null;
  const rest = found[2].trim();
  const dash = rest.lastIndexOf(" - ");
  const detail = (dash === -1 ? rest : rest.slice(0, dash)).trim().replace(/^"|"$/g, "");
  return { gate: found[1].toLowerCase(), detail };
}

export const OVERRIDE_PHRASE = "evaluate anyway";
const OVERRIDABLE = new Set(["blacklist", "dealbreaker"]);

/** What to tell the user, and whether "Evaluate anyway" applies. */
export function gateOutcome({ gate, detail }) {
  const d = detail ? ` (${detail})` : "";
  switch (gate) {
    case "blacklist":
      return { message: `Not evaluated: this company is on your do-not-apply list${d}. Nothing was saved.`, overridable: true };
    case "dealbreaker":
      return { message: `Not evaluated: this posting hits one of your dealbreakers${d}. Nothing was saved.`, overridable: true };
    case "posting_closed":
      return { message: "This posting is closed, so there was nothing to evaluate. If it's still live somewhere, paste the job text instead.", overridable: false };
    case "jd_unavailable":
      return { message: "The posting couldn't be read. Paste the job description text and evaluate that instead.", overridable: false };
    case "agency":
    case "agency_confirmation":
      return { message: `This looks like a recruiter or agency posting${d}. Evaluate it again with the agency named, so the report and tracker say who it came through.`, overridable: false };
    default:
      return { message: `The evaluation stopped to ask something first (${gate}${detail ? `: ${detail}` : ""}). Nothing was saved.`, overridable: false };
  }
}

export function isOverridableGate(gate) {
  return OVERRIDABLE.has(String(gate));
}
