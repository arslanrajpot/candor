// A 503 "high demand" from Gemini is retried with waits; our own quota (429)
// and a bad key are not, since waiting a minute does not fix them. No network:
// the request function is injected.
// Run: node --test tests/gemini-overload-retry.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callGeminiText as callWithRetry, isTransientGeminiError as transient } from '../lib/gemini-text-worker.mjs';

const okResponse = { response: { text: () => 'ok', usageMetadata: { totalTokenCount: 3 } } };
const busy = new Error('[503 Service Unavailable] This model is currently experiencing high demand.');

test('a 503 overload is retried and the run succeeds', async () => {
  let calls = 0;
  const waits = [];
  const { text } = await callWithRetry({
    apiKey: 'k', userPrompt: 'p', retryDelaysMs: [5, 6, 7],
    sleep: async (ms) => { waits.push(ms); }, onRetry: () => {},
    _generate: async () => { calls += 1; if (calls < 3) throw busy; return okResponse; },
  });
  assert.equal(text, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(waits, [5, 6]);
});

test('retries stop after the last delay and the overload error surfaces', async () => {
  let calls = 0;
  await assert.rejects(
    callWithRetry({ apiKey: 'k', userPrompt: 'p', retryDelaysMs: [1, 1], sleep: async () => {}, onRetry: () => {}, _generate: async () => { calls += 1; throw busy; } }),
    /high demand/,
  );
  assert.equal(calls, 3);
});

test('a quota limit or a bad key is not retried', async () => {
  for (const e of [new Error('[429 Too Many Requests] RESOURCE_EXHAUSTED'), new Error('API key not valid')]) {
    let calls = 0;
    await assert.rejects(callWithRetry({ apiKey: 'k', userPrompt: 'p', sleep: async () => {}, onRetry: () => {}, _generate: async () => { calls += 1; throw e; } }));
    assert.equal(calls, 1, e.message);
  }
  assert.equal(transient(busy), true);
  assert.equal(transient(new Error('fetch failed')), true);
  assert.equal(transient(new Error('[400 Bad Request] invalid argument')), false);
});
