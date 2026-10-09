"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Send, Lock, ExternalLink, Check } from "lucide-react";
import { useJobs } from "@/components/jobs/job-store";
import { useApply } from "@/components/apply/apply-provider";
import { useAccess } from "@/components/access-provider";
import { statusWriteError } from "@/lib/home/status-result.mjs";

// The "Apply" CTA. Brand fill only when the score is at/above the apply line
// and legitimacy is not caution (#4206). Enabled ONLY when the tailored CV
// for THIS offer is ready (the tracker's PDF column is ✅, or a pdf worker for
// this #n just finished). On click it opens the apply form-proxy for the offer
// (where the user reviews and submits it themselves — never auto-submit).
export function ApplyButton({
  n,
  url,
  company,
  pdfReady,
  quiet = false,
}: {
  n: string;
  url?: string;
  company: string;
  pdfReady: boolean;
  quiet?: boolean;
}) {
  const router = useRouter();
  const { jobs } = useJobs();
  const apply = useApply();
  const canProxy = useAccess().canVisit("/apply");

  const pdfJobDone = jobs.some((j) => j.kind === "pdf" && j.input === n && j.status === "done");
  const hasUrl = !!url && /^https?:\/\//i.test(url);
  const ready = (pdfReady || pdfJobDone) && hasUrl;

  if (!ready) {
    return (
      <button
        type="button"
        disabled
        title={!hasUrl ? "No application URL on this report" : "Generate the tailored CV (PDF) first to apply"}
        className="inline-flex cursor-not-allowed items-center justify-center gap-1.5 rounded-full border border-border bg-surface/40 px-3.5 py-1 text-xs font-medium text-faint max-sm:min-h-[44px]"
      >
        <Lock className="size-3.5" /> Apply
      </button>
    );
  }
  // With accounts, the form-proxy (a browser driven on the server) is the
  // administrator's. Everyone else applies on the employer's own site, then
  // records it here.
  if (!canProxy) return <ApplyOnSite n={n} url={url!} quiet={quiet} />;
  return (
    <button
      type="button"
      onClick={() => {
        // n + from ride along so the Apply page can mark this row Applied,
        // return the user to the page they left, and resolve THIS report's own
        // tailored CV rather than the newest one for the company. Read straight
        // off the handler's own location: usePathname() drops the query and
        // hash, which is where the list filter and the row anchor live.
        const { pathname, search, hash } = window.location;
        apply.open(url!, { prefill: true, company, n, from: `${pathname}${search}${hash}` });
        router.push("/apply");
      }}
      className={
        quiet
          ? "inline-flex items-center justify-center gap-1.5 rounded-full border border-border bg-transparent px-3.5 py-1 text-xs font-medium text-muted transition-colors hover:border-foreground/20 hover:text-foreground max-sm:min-h-[44px]"
          : "inline-flex items-center justify-center gap-1.5 rounded-full bg-brand px-3.5 py-1 text-xs font-medium text-brand-foreground shadow-sm transition-colors hover:bg-brand-200 max-sm:min-h-[44px]"
      }
      title={
        quiet
          ? "Apply — below the apply line or caution; opens the form pre-filled, you review and submit yourself"
          : "Apply — opens the form pre-filled, you review and submit yourself"
      }
    >
      <Send className="size-3.5" /> Apply
    </button>
  );
}

function ApplyOnSite({ n, url, quiet }: { n: string; url: string; quiet: boolean }) {
  const router = useRouter();
  const [opened, setOpened] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  async function markApplied() {
    if (saving.current) return;
    saving.current = true;
    setState("saving");
    setError(null);
    try {
      const response = await fetch("/api/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ n, status: "Applied" }) });
      const result = await response.json().catch(() => null);
      const failure = statusWriteError(response.ok, result, "Applied");
      if (failure) {
        setError(failure);
        setState("idle");
        return;
      }
      setState("done");
      router.refresh();
    } catch {
      setError("Could not confirm the change. Check your pipeline, then retry.");
      setState("idle");
    } finally {
      saving.current = false;
    }
  }

  const base = "inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium transition-colors max-sm:min-h-[44px]";
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => setOpened(true)}
        title="Opens the employer's application page in a new tab. You fill it in and submit it yourself."
        className={
          quiet
            ? `${base} border border-border bg-transparent text-muted hover:border-foreground/20 hover:text-foreground`
            : `${base} bg-brand text-brand-foreground shadow-sm hover:bg-brand-200`
        }
      >
        <Send className="size-3.5" /> Apply <ExternalLink className="size-3" aria-hidden="true" />
      </a>
      {opened && state !== "done" ? (
        <button type="button" onClick={markApplied} disabled={state === "saving"} className={`${base} border border-border text-foreground hover:border-brand/40 hover:text-brand disabled:opacity-60`}>
          {state === "saving" ? "Saving…" : "Mark as applied"}
        </button>
      ) : null}
      {state === "done" ? (
        <span role="status" className="inline-flex items-center gap-1 text-xs text-brand-text">
          <Check className="size-3.5" /> Marked applied
        </span>
      ) : null}
      {error ? (
        <span role="alert" className="text-xs text-red-500">
          {error}
        </span>
      ) : null}
    </span>
  );
}
