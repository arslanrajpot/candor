// A local reverse proxy that lets a user's agent run on the company Anthropic
// key without ever seeing it, and that stops at their monthly cap.
//
// The agent is started with ANTHROPIC_BASE_URL pointing here and a one-run
// token as its API key. Each request is checked against that run's remaining
// allowance, forwarded to api.anthropic.com with the real company key, and
// metered from the response's usage block (JSON or streamed). The token dies
// with the run. Listens on 127.0.0.1 only.
import http from "node:http";
import { randomBytes } from "node:crypto";
import { costOf } from "./pricing.mjs";

const UPSTREAM = "https://api.anthropic.com";
// Only what a Claude Code run needs. Anything else is refused, so a run token
// can't reach Files, Batches, Admin or other endpoints on the company account.
const ALLOWED = [/^\/v1\/messages(\?|$)/, /^\/v1\/messages\/count_tokens(\?|$)/, /^\/v1\/models(\/[^/?]+)?(\?|$)/];
const MAX_BODY_BYTES = 32 * 1024 * 1024;

const runs = new Map();
let serverPromise = null;

function anthropicError(res, status, type, message) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ type: "error", error: { type, message } }));
}

function tokenFrom(req) {
  const key = req.headers["x-api-key"];
  if (typeof key === "string" && key) return key;
  const auth = req.headers.authorization;
  return typeof auth === "string" && auth.startsWith("Bearer ") ? auth.slice(7) : "";
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("request too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Incremental SSE parser that keeps the latest usage seen in a Messages stream. */
export function createStreamMeter() {
  let buffer = "";
  let model = "";
  const usage = {};
  function handleEvent(data) {
    let evt;
    try {
      evt = JSON.parse(data);
    } catch {
      return;
    }
    if (evt?.type === "message_start" && evt.message) {
      model = evt.message.model || model;
      Object.assign(usage, evt.message.usage || {});
    } else if (evt?.type === "message_delta" && evt.usage) {
      // message_delta usage is cumulative for output and may restate input fields.
      Object.assign(usage, evt.usage);
    }
  }
  return {
    push(text) {
      buffer += text;
      let idx;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).trimEnd();
        buffer = buffer.slice(idx + 1);
        if (line.startsWith("data:")) handleEvent(line.slice(5).trim());
      }
    },
    result: () => ({ model, usage }),
  };
}

async function handle(req, res, companyKey, fetchImpl) {
  const run = runs.get(tokenFrom(req));
  if (!run) return anthropicError(res, 401, "authentication_error", "This run's access has ended.");
  const path = req.url || "/";
  if (!ALLOWED.some((re) => re.test(path))) return anthropicError(res, 403, "permission_error", "Not available on this plan.");

  const metered = req.method === "POST" && /^\/v1\/messages(\?|$)/.test(path);
  if (metered && Number.isFinite(run.capUsd) && run.spentUsd >= run.capUsd) {
    return anthropicError(
      res,
      403,
      "permission_error",
      `Monthly AI allowance reached ($${run.capUsd.toFixed(2)}). Ask the administrator, or add your own API key.`,
    );
  }

  let body;
  try {
    body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
  } catch {
    return anthropicError(res, 413, "request_too_large", "Request too large.");
  }

  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    const lower = name.toLowerCase();
    if (["host", "x-api-key", "authorization", "content-length", "connection", "accept-encoding"].includes(lower)) continue;
    if (typeof value === "string") headers[lower] = value;
  }
  // The run's own upstream key (a user's own API key) or the company key. Either
  // way the agent only ever held its one-run token, never the real key.
  const upstreamKey = run.upstreamKey || companyKey;
  if (!upstreamKey) return anthropicError(res, 401, "authentication_error", "No API key is available for this run.");
  headers["x-api-key"] = upstreamKey;

  let upstream;
  try {
    upstream = await fetchImpl(UPSTREAM + path, { method: req.method, headers, body });
  } catch {
    return anthropicError(res, 502, "api_error", "Couldn't reach Anthropic.");
  }

  const outHeaders = {};
  upstream.headers.forEach((value, name) => {
    if (!["content-length", "content-encoding", "transfer-encoding", "connection"].includes(name)) outHeaders[name] = value;
  });
  res.writeHead(upstream.status, outHeaders);

  const isStream = (upstream.headers.get("content-type") || "").includes("text/event-stream");
  const meter = isStream ? createStreamMeter() : null;
  const decoder = new TextDecoder();
  const jsonChunks = [];
  try {
    if (upstream.body) {
      for await (const chunk of upstream.body) {
        res.write(chunk);
        if (!metered || upstream.status >= 400) continue;
        if (meter) meter.push(decoder.decode(chunk, { stream: true }));
        else jsonChunks.push(Buffer.from(chunk));
      }
    }
  } finally {
    res.end();
  }

  if (!metered || upstream.status >= 400) return;
  let model = "";
  let usage = {};
  if (meter) ({ model, usage } = meter.result());
  else {
    try {
      const json = JSON.parse(Buffer.concat(jsonChunks).toString("utf8"));
      model = json.model;
      usage = json.usage || {};
    } catch {
      return;
    }
  }
  const cost = costOf(model, usage);
  run.spentUsd += cost;
  try {
    run.onUsage?.({ model, usage, costUsd: cost });
  } catch (err) {
    console.error("[metering] could not record usage:", err?.message);
  }
}

/** Start the proxy once per process. Resolves to its port. */
export function ensureMeteringProxy({ companyKey = "", fetchImpl = fetch } = {}) {
  // Runs can carry their own upstream key (registerRun upstreamKey), so the
  // proxy also serves accounts that use their own key when no company key exists.
  if (serverPromise) return serverPromise;
  serverPromise = new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      handle(req, res, companyKey, fetchImpl).catch(() => anthropicError(res, 500, "api_error", "Proxy error."));
    });
    server.on("error", (err) => {
      serverPromise = null;
      reject(err);
    });
    // unref: the proxy never keeps the process alive on its own.
    server.unref();
    server.listen(0, "127.0.0.1", () => resolve({ port: server.address().port, server }));
  });
  return serverPromise;
}

/**
 * Register a run. `spentUsd` is what the user has already used this month.
 * `upstreamKey`: the key this run's calls go out with (a user's own key, no
 * cap); without it the proxy's company key is used and `capUsd` applies.
 * @returns {string} the token the agent uses as its API key
 */
export function registerRun({ userId, capUsd, spentUsd, onUsage, upstreamKey = "" }) {
  const token = `cvrun-${randomBytes(24).toString("base64url")}`;
  const cap = capUsd === Infinity ? Infinity : Number(capUsd) || 0;
  runs.set(token, { userId, capUsd: cap, spentUsd: Number(spentUsd) || 0, onUsage, upstreamKey: String(upstreamKey || "") });
  return token;
}

export function endRun(token) {
  runs.delete(token);
}
