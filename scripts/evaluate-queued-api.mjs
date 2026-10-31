#!/usr/bin/env node
/**
 * evaluate-queued-api.mjs — run the queued full evaluations (batch/batch-input.tsv)
 * on a plain model API, with no tools.
 *
 * The unattended sweeps on GitHub Actions run on Gemini through its API
 * (CAREER_OPS_CLI=gemini). The digest and shortlist steps already do that with
 * a bare text call (lib/gemini-text-worker.mjs explains why: the `gemini` CLI's
 * own tool sandbox is unverified). The evaluation step did not: draft-apply
 * handed the queue to batch/batch-runner.sh --cli gemini, which needs the
 * `gemini` CLI, so every queued role failed with "'gemini' not found in PATH"
 * and no evaluation ever reached the tracker.
 *
 * This does the same job the same tool-less way the dashboard's provider
 * evaluations do: the platform fetches the posting, web/scripts/provider-eval.mjs
 * makes one API call with the full evaluation rubric and report template, and
 * the platform itself saves the report and tracker row
 * (web/src/lib/report-persist.mjs persistEvaluation). The model never touches
 * a file.
 *
 *   node scripts/evaluate-queued-api.mjs [--limit N] [--dry-run]
 *
 * Env: GEMINI_API_KEY (required). CANDOR_QUEUE_MODEL overrides the model,
 * CANDOR_QUEUE_BASE_URL the endpoint (both for tests).
 * Exit: 0 done (some may have failed; see batch-state.tsv), 2 not configured,
 * 75 the provider's rate limit or quota stopped the run (retry later).
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { isMainModule } from "../lib/is-main-module.mjs";
import { DEFAULT_GEMINI_MODEL } from "../lib/gemini-text-worker.mjs";
import { prefetchJdText } from "../web/src/lib/jd-prefetch.mjs";
import { buildPrompt } from "../web/src/lib/run-prompts.mjs";
import { parseReportEnvelope } from "../web/src/lib/report-envelope.mjs";
import { persistEvaluation } from "../web/src/lib/report-persist.mjs";
import { parseGate, gateOutcome } from "../web/src/lib/eval-gates.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const GEMINI_OPENAI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const STATE_HEADER = "id\turl\tstatus\tstarted_at\tcompleted_at\treport_num\tscore\terror\tretries";
const MAX_RETRIES = 2;
// Statuses that mean "done with this one": never re-run.
const FINAL = new Set(["completed", "skipped", "needs_confirmation"]);

const tsvCell = (v) => String(v ?? "-").replace(/[\t\r\n]+/g, " ").slice(0, 300) || "-";

export function readQueue(root) {
  const file = join(root, "batch/batch-input.tsv");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .filter(([id, url]) => /^\d+$/.test(id ?? "") && /^https?:\/\//.test(url ?? ""))
    .map(([id, url]) => ({ id, url }));
}

export function readState(root) {
  const file = join(root, "batch/batch-state.tsv");
  const rows = new Map();
  if (!existsSync(file)) return rows;
  for (const line of readFileSync(file, "utf8").split("\n").slice(1)) {
    const cells = line.split("\t");
    if (!/^\d+$/.test(cells[0] ?? "")) continue;
    const [id, url, status, started, completed, reportNum, score, error, retries] = cells;
    rows.set(id, { id, url, status, started, completed, reportNum, score, error, retries: Number(retries) || 0 });
  }
  return rows;
}

export function writeState(root, rows) {
  const file = join(root, "batch/batch-state.tsv");
  const body = [...rows.values()]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((r) => [r.id, r.url, r.status, r.started, r.completed, r.reportNum, r.score, r.error, r.retries].map(tsvCell).join("\t"));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${STATE_HEADER}\n${body.join("\n")}${body.length ? "\n" : ""}`);
  renameSync(tmp, file);
}

/** Queued jobs still to run: never finished, and under the retry limit. */
export function pendingJobs(queue, state, limit) {
  return queue.filter((job) => {
    const row = state.get(job.id);
    if (!row) return true;
    if (FINAL.has(row.status)) return false;
    return row.retries < MAX_RETRIES;
  }).slice(0, limit);
}

function runProvider({ root, prompt, url, env }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(root, "web/scripts/provider-eval.mjs"), prompt], {
      cwd: root,
      env: {
        ...env,
        CANDOR_EVAL_MODE: "modes/oferta.md",
        CANDOR_POSTING_URL: url,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ code, out, err }));
    child.on("error", (e) => resolve({ code: 1, out, err: `${err}${e.message}` }));
  });
}

const isRateLimit = (text) => /rate limit|free quota|status 429|RESOURCE_EXHAUSTED/i.test(text);

/** Evaluate one queued posting. Returns the new state row (and whether to stop the run). */
export async function evaluateOne({ job, root, env, today, deps = {} }) {
  const started = new Date().toISOString();
  const base = { id: job.id, url: job.url, started, reportNum: "-", score: "-", error: "-" };
  const done = (fields) => ({ ...base, completed: new Date().toISOString(), ...fields });

  const prefetched = await (deps.prefetch ?? prefetchJdText)(job.url, root);
  if (prefetched?.blocked) return { row: done({ status: "skipped", error: "private address" }) };
  if (prefetched?.closed) return { row: done({ status: "skipped", error: `closed: ${prefetched.closed}` }) };

  const prompt = buildPrompt({
    kind: "evaluate",
    input: job.url,
    memory: "",
    today,
    jdText: prefetched?.text || undefined,
    jdFence: prefetched?.text ? randomUUID().slice(0, 12) : undefined,
  });
  const run = await (deps.runProvider ?? runProvider)({ root, prompt, url: job.url, env });
  if (run.code !== 0) {
    const message = (run.err.trim().split("\n").pop() || "the provider call failed").slice(0, 200);
    return { row: done({ status: "failed", error: message }), stop: isRateLimit(run.err) };
  }

  const gate = parseGate(run.out);
  const envelope = parseReportEnvelope(run.out);
  if (envelope.ok !== true) {
    if (gate) return { row: done({ status: "needs_confirmation", error: gateOutcome(gate).message }) };
    return { row: done({ status: "failed", error: envelope.error }) };
  }
  const saved = await (deps.persist ?? persistEvaluation)({
    spawnFn: spawn,
    execPath: process.execPath,
    root,
    env: { ...process.env, CAREER_OPS_ROOT: root, CAREER_OPS_DATA_DIR: root },
    markdown: envelope.markdown,
    url: job.url,
    today,
  });
  if (!saved.ok) return { row: done({ status: "failed", error: saved.error }) };
  return { row: done({ status: "completed", reportNum: saved.num, score: Number.isFinite(saved.score) ? saved.score.toFixed(1) : "-" }) };
}

const USAGE = `Usage: node scripts/evaluate-queued-api.mjs [--limit N] [--dry-run]

Runs the queued full evaluations in batch/batch-input.tsv on Gemini's API with
no tools, saving each report and tracker row, and records the outcome in
batch/batch-state.tsv. Needs GEMINI_API_KEY. Called by draft-apply-sweep.sh.`;

export async function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const limitAt = argv.indexOf("--limit");
  const limit = limitAt === -1 ? 10 : Math.max(1, Number(argv[limitAt + 1]) || 10);
  const dryRun = argv.includes("--dry-run");
  const key = String(env.GEMINI_API_KEY ?? "").trim();
  if (!key && !dryRun) {
    console.error("evaluate-queued-api: GEMINI_API_KEY is not set.");
    return 2;
  }
  const root = env.CAREER_OPS_ROOT || ROOT;
  const queue = readQueue(root);
  const state = readState(root);
  const jobs = pendingJobs(queue, state, limit);
  console.log(`${jobs.length} queued evaluation(s) to run (limit ${limit}).`);
  if (dryRun) {
    for (const j of jobs) console.log(`[dry-run] would evaluate #${j.id} ${j.url}`);
    return 0;
  }
  const providerEnv = {
    PATH: env.PATH,
    HOME: env.HOME,
    CANDOR_PROVIDER_BASE_URL: env.CANDOR_QUEUE_BASE_URL || GEMINI_OPENAI_BASE,
    CANDOR_PROVIDER_API_KEY: key,
    CANDOR_PROVIDER_MODEL: env.CANDOR_QUEUE_MODEL || DEFAULT_GEMINI_MODEL,
    CANDOR_PROVIDER_LABEL: "Google Gemini",
  };
  const today = new Date().toISOString().slice(0, 10);
  for (const job of jobs) {
    console.log(`Evaluating #${job.id} ${job.url} …`);
    const previous = state.get(job.id);
    const { row, stop } = await evaluateOne({ job, root, env: providerEnv, today });
    row.retries = row.status === "failed" ? (previous?.retries ?? 0) + 1 : previous?.retries ?? 0;
    state.set(job.id, row);
    writeState(root, state);
    console.log(`  → ${row.status}${row.reportNum !== "-" ? ` report ${row.reportNum} (${row.score}/5)` : ""}${row.error !== "-" ? `: ${row.error}` : ""}`);
    if (stop) {
      console.log("Stopping: the provider's rate limit or quota is used up. The rest stay queued for the next run.");
      return 75;
    }
  }
  return 0;
}

if (isMainModule(import.meta.url)) {
  main().then((code) => process.exit(code), (err) => {
    console.error(`evaluate-queued-api: ${err?.message || err}`);
    process.exit(1);
  });
}
