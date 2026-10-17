// Run: node --test tests/lib/spend-tier.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeModelForTier, spendTier } from "../../src/lib/spend-tier.mjs";
import { claudeCliArgs, argValue } from "../../src/lib/claude-invocation.mjs";

test("the profile's spend tier picks the evaluating model", () => {
  assert.equal(claudeModelForTier(spendTier({ spend_tier: "economy" })), "haiku");
  assert.equal(claudeModelForTier(spendTier({ spend_tier: "Premium" })), "opus");
  assert.equal(claudeModelForTier(spendTier({ spend_tier: "standard" })), "sonnet");
});

test("absent or invalid tiers fall back to standard, as modes/_shared.md says", () => {
  for (const profile of [null, {}, { spend_tier: "cheap" }, { spend_tier: 3 }]) assert.equal(spendTier(profile), "standard");
});

test("the model reaches the Claude command line, and only a safe value does", () => {
  assert.equal(argValue(claudeCliArgs({ kind: "evaluate", prompt: "p", model: "haiku" }), "--model"), "haiku");
  assert.equal(claudeCliArgs({ kind: "evaluate", prompt: "p" }).includes("--model"), false);
  assert.equal(claudeCliArgs({ kind: "evaluate", prompt: "p", model: "x --dangerously" }).includes("--model"), false);
});
