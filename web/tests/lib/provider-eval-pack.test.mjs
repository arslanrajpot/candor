// The evaluation an API model (OpenRouter, NVIDIA, Gemini…) gets must be the
// same rubric and report shape as an agent run's.
// Run: node --test tests/lib/provider-eval-pack.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { apiEvalMode, machineSummarySchema, readContext, systemContent, usageLine } from "../../scripts/provider-eval.mjs";
import { parseUsageLine } from "../../src/lib/provider-usage.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

test("the real evaluation mode reaches the model whole: rubric, verdict and report template", () => {
  const files = readContext(ROOT, "modes/oferta.md");
  const mode = files.find((f) => f.path === "modes/oferta.md").text;
  for (const heading of ["## Block G", "## Verdict (lead)", "## Risk Summary", "## Report template", "## Machine Summary", "## Score Evidence", "## Job Description (archived verbatim)"]) {
    assert.ok(mode.includes(heading), heading);
  }
  assert.doesNotMatch(mode, /\[…truncated\]/, "nothing may be cut off");
  assert.doesNotMatch(mode, /### 2\. Record in tracker/, "steps that write files are the platform's, not the model's");
});

test("the Machine Summary schema is included, with its full field list", () => {
  const files = readContext(ROOT, "modes/oferta.md");
  const schema = files.find((f) => f.path === "batch/batch-prompt.md");
  assert.ok(schema, "schema section included");
  for (const field of ["company:", "score:", "risk_summary", "requirement_importance"]) assert.ok(schema.text.includes(field), field);
  assert.ok(schema.text.length < 20_000, "only the schema section, not the whole batch prompt");
});

test("pack helpers cope with files that lack the expected sections", () => {
  assert.equal(apiEvalMode("# Mode\nno post-evaluation section"), "# Mode\nno post-evaluation section");
  assert.equal(machineSummarySchema("# nothing here"), null);
});

test("Anthropic models behind a gateway get a cacheable system prompt; others a plain string", () => {
  const cached = systemContent("ctx", "anthropic/claude-sonnet-5-5");
  assert.deepEqual(cached, [{ type: "text", text: "ctx", cache_control: { type: "ephemeral" } }]);
  assert.equal(systemContent("ctx", "meta-llama/llama-4:free"), "ctx");
});

test("token use travels from the runner to the dashboard", () => {
  const line = usageLine({ prompt_tokens: 30000, completion_tokens: 2500, cost: 0.012 });
  assert.deepEqual(parseUsageLine(line), { tokens: 32500, costUsd: 0.012 });
  assert.deepEqual(parseUsageLine(usageLine({ prompt_tokens: 10, completion_tokens: 5 })), { tokens: 15, costUsd: null });
  assert.equal(parseUsageLine("error: the provider rejected the API key"), null);
});
