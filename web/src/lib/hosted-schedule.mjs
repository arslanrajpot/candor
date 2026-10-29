// On the hosted service (Render's free plan) nothing on the server can run a
// schedule: the image has no cron, and the instance sleeps after 15 idle
// minutes. Scheduled scans there are run by the GitHub Actions sweeps
// workflow, once an hour at HOSTED_MINUTE past (.github/workflows/sweeps.yml,
// "scheduled"), against the same schedule file the dashboard edits.

export const HOSTED_MINUTE = 20;

/** True when render-start.sh started this server (the hosted service). */
export function isHostedService(env = process.env) {
  return Boolean(String(env.CANDOR_SYNC_STATE_DIR ?? "").trim());
}

/** The next hourly check after `now`, as an ISO string. */
export function nextHostedCheck(now = new Date()) {
  const next = new Date(now);
  next.setUTCSeconds(0, 0);
  next.setUTCMinutes(HOSTED_MINUTE);
  if (next <= now) next.setUTCHours(next.getUTCHours() + 1);
  return next.toISOString();
}

/** Whether a schedule store (data/scheduled-jobs.json) has a job due now. */
export function hasDueJob(store, nowMs = Date.now()) {
  for (const job of Array.isArray(store?.jobs) ? store.jobs : []) {
    if (job?.status !== "active") continue;
    const due = Date.parse(job.nextRunAt || job.startAt);
    if (Number.isFinite(due) && due <= nowMs) return true;
  }
  return false;
}
