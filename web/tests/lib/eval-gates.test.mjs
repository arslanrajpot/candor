// Run: node --experimental-strip-types --test tests/lib/eval-gates.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { gateOutcome, parseGate } from "../../src/lib/eval-gates.mjs";
import { evaluateRunOutcome } from "../../src/lib/report-persist.mjs";
import { buildPrompt } from "../../src/lib/run-prompts.mjs";
import { readJobStream } from "../../src/lib/job-stream.mjs";

test("the closing needs_confirmation line is read, with its detail", () => {
  assert.deepEqual(parseGate('…reasoning…\nneeds_confirmation: blacklist "Acme Corp" - rerun with "evaluate anyway" to evaluate'), { gate: "blacklist", detail: "Acme Corp" });
  assert.deepEqual(parseGate('needs_confirmation: dealbreaker "no on-site roles" - rerun with "evaluate anyway" to evaluate\n'), { gate: "dealbreaker", detail: "no on-site roles" });
  assert.equal(parseGate("A normal report with no gate line."), null);
});

test("a gate stop is explained, not reported as a failed run", () => {
  const gate = parseGate('needs_confirmation: blacklist "Acme Corp" - rerun with "evaluate anyway" to evaluate');
  const out = evaluateRunOutcome({ envelope: undefined, noOutputMessage: null, sawError: false, cleanExit: true, gate });
  assert.equal(out.ok, false);
  assert.match(out.message, /do-not-apply list \(Acme Corp\)/);
  assert.doesNotMatch(out.message, /re-run it to verify/);
  assert.equal(out.overridable, true);
  assert.equal(gateOutcome({ gate: "agency", detail: "x" }).overridable, false, "only the user's own rules can be overruled");
  assert.equal(gateOutcome({ gate: "jd_unavailable", detail: "" }).overridable, false);
});

test("a report that was saved wins over a stray gate line", () => {
  const gate = { gate: "blacklist", detail: "Acme" };
  assert.deepEqual(evaluateRunOutcome({ envelope: { ok: true }, noOutputMessage: null, sawError: false, cleanExit: true, gate }), { ok: true });
});

test("Evaluate anyway puts the user's decision in the prompt, only when asked", () => {
  const base = { kind: "evaluate", input: "https://x.test/job/1", memory: "", today: "2026-10-14" };
  assert.match(buildPrompt({ ...base, evaluateAnyway: true }), /chose to evaluate anyway/);
  assert.doesNotMatch(buildPrompt(base), /chose to evaluate anyway/);
});

test("the gate reaches the client with the run's error", async () => {
  const body = new Blob([JSON.stringify({ type: "error", msg: "Not evaluated", gate: "dealbreaker", overridable: true }) + "\n"]).stream();
  const done = await readJobStream(body, () => {});
  assert.deepEqual(done, { status: "error", message: "Not evaluated", gate: "dealbreaker", overridable: true });
});
