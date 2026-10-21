import { pipelineSummary } from "@/lib/career-ops";

export const runtime = "nodejs";
export const dynamic = "force-dynamic"; // always read fresh local files

// Exposes the user's pipeline (inbox + tracker) to the client so the assistant
// can resolve "all the Anthropic ones" to concrete postings CLIENT-SIDE — the
// model only ever emits a company name, never URLs (no hallucination, no tokens).
export async function GET() {
  const s = pipelineSummary();
  return Response.json({
    // Pending postings only: every consumer skips processed ones, and a long-
    // running pipeline holds thousands of them, re-sent on every page load.
    inbox: s.inbox.filter((j) => !j.done),
    applications: s.applications,
    root: s.root,
    rootExists: s.rootExists,
  });
}
