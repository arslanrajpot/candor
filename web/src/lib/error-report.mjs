// One structured line per server error, so a failure in production can be
// found in the host's log (Render's Logs tab) and matched to the digest the
// user's error page shows. Deliberately small: no headers (they carry the
// session cookie), no query string (confirmation and reset links carry their
// token there), no request body.

/**
 * @param {unknown} err
 * @param {{ path?: string, method?: string }} request
 * @param {{ routerKind?: string, routePath?: string, routeType?: string }} context
 * @param {Date} [now]
 */
export function errorReportLine(err, request = {}, context = {}, now = new Date()) {
  const message = err instanceof Error ? err.message : String(err);
  const digest = err && typeof err === "object" && "digest" in err ? String(err.digest) : undefined;
  return JSON.stringify({
    level: "error",
    at: now.toISOString(),
    method: request.method,
    path: String(request.path ?? "").split("?")[0],
    route: context.routePath,
    routeType: context.routeType,
    digest,
    error: err instanceof Error ? err.name : typeof err,
    message: message.slice(0, 500),
  });
}
