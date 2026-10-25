// The client's address, for rate limits. The first X-Forwarded-For entry is
// whatever the client chose to send, so limits keyed on it could be dodged by
// changing a header on every request. The hosted instance sits behind
// Cloudflare (then Render), which sets CF-Connecting-IP itself and overwrites
// any value a client sends; that is trusted first. Without it, the LAST
// X-Forwarded-For hop is used: it was added by the proxy nearest this server,
// not by the client. Edge-safe: no node imports.

const IP_ISH = /^[0-9a-f:.]{2,45}$/i;

/** @param {{ get(name: string): string | null }} headers */
export function trustedClientIp(headers) {
  for (const name of ["cf-connecting-ip", "true-client-ip"]) {
    const v = headers.get(name)?.trim();
    if (v && IP_ISH.test(v)) return v;
  }
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return last;
  }
  return headers.get("x-real-ip")?.trim() || "unknown";
}
