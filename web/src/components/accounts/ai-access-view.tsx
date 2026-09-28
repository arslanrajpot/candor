"use client";

import { useState } from "react";
import { KeyRound, Building2, ShieldCheck, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/accounts/auth-card";

type Access = "admin" | "own-key" | "company" | "none";

export function AiAccessView(props: {
  name: string;
  email: string;
  access: Access;
  plan: "none" | "company";
  keyInfo: { hint: string; createdAt: string } | null;
  monthlyCapUsd: number;
  spendThisMonthUsd: number;
  requestedAt: string | null;
  companyPlanAvailable: boolean;
  adminContact: string;
  hasEvaluationModel?: boolean;
  /** The "Evaluation model" section, rendered for everyone (admin included). */
  children?: React.ReactNode;
}) {
  const [keyInfo, setKeyInfo] = useState(props.keyInfo);
  const [key, setKey] = useState("");
  const [requestedAt, setRequestedAt] = useState(props.requestedAt);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const access: Access = props.access === "admin" ? "admin" : keyInfo ? "own-key" : props.plan === "company" ? "company" : "none";

  async function call(label: string, url: string, method: string, body?: unknown) {
    setBusy(label);
    setMessage(null);
    try {
      const res = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ kind: "error", text: data.error ?? "Something went wrong." });
        return null;
      }
      return data;
    } catch {
      setMessage({ kind: "error", text: "Could not reach the server." });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function saveKey(e: React.FormEvent) {
    e.preventDefault();
    const data = await call("save", "/api/account/api-key", "PUT", { key });
    if (data) {
      setKeyInfo(data.key);
      setKey("");
      setMessage({ kind: "ok", text: "Key saved. Your AI runs now use it." });
    }
  }

  async function removeKey() {
    if (!window.confirm("Remove your API key? AI runs will stop working unless you have the company plan.")) return;
    const data = await call("remove", "/api/account/api-key", "DELETE");
    if (data) {
      setKeyInfo(null);
      setMessage({ kind: "ok", text: "Key removed." });
    }
  }

  async function requestPlan() {
    const data = await call("request", "/api/account/request-plan", "POST");
    if (data) {
      setRequestedAt(data.requestedAt);
      setMessage({ kind: "ok", text: "Request sent. The administrator will review it." });
    }
  }

  const usedPct = props.monthlyCapUsd > 0 ? Math.min(100, Math.round((props.spendThisMonthUsd / props.monthlyCapUsd) * 100)) : 0;

  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="font-display text-2xl tracking-tight text-landing">AI access</h1>
      <p className="mt-1 text-sm text-muted">
        Signed in as {props.name ? `${props.name} · ` : ""}
        {props.email}
      </p>

      <section className="mt-6 rounded-2xl border border-border bg-surface/40 p-5" aria-labelledby="status-title">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden="true" />
          <div>
            <h2 id="status-title" className="font-medium text-foreground">
              {access === "admin" && "You're the administrator"}
              {access === "own-key" && "AI runs use your own API key"}
              {access === "company" && "AI runs are covered by the company plan"}
              {access === "none" && "AI runs aren't set up yet"}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {access === "admin" && "Your runs use the server's own Claude setup, as before, unless you pick an evaluation model below."}
              {access === "own-key" && `Evaluations, CV tailoring and cover letters run on your key (${keyInfo?.hint}). Anthropic bills your account directly.`}
              {access === "company" &&
                `You've used $${props.spendThisMonthUsd.toFixed(2)} of your $${props.monthlyCapUsd.toFixed(2)} monthly allowance.`}
              {access === "none" &&
                (props.hasEvaluationModel
                  ? "Evaluations run on the model you picked below. For tailored CVs, cover letters and the assistant, add an Anthropic API key or ask for the company plan."
                  : "Everything else works: your CV, pipeline, tracker and reports. To run AI evaluations, pick an evaluation model below (several are free), add your Anthropic API key, or ask for the company plan.")}
            </p>
            {access === "company" && (
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-hover" aria-hidden="true">
                <div className="h-full rounded-full bg-brand" style={{ width: `${usedPct}%` }} />
              </div>
            )}
          </div>
        </div>
      </section>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "mt-4 text-sm text-red-500" : "mt-4 text-sm text-brand"}>
          {message.text}
        </p>
      )}

      {props.children}

      {access !== "admin" && (
        <>
          <section className="mt-6 rounded-2xl border border-border bg-surface/40 p-5" aria-labelledby="key-title">
            <div className="flex items-center gap-2">
              <KeyRound className="size-4 text-faint" aria-hidden="true" />
              <h2 id="key-title" className="font-medium text-foreground">
                Your Anthropic API key (Claude)
              </h2>
            </div>
            <p className="mt-1 text-sm text-muted">
              Create one at{" "}
              <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer" className="text-brand underline-offset-2 hover:underline">
                console.anthropic.com
              </a>
              . It&apos;s stored encrypted and never shown again. One evaluation typically uses about $0.70 of API credit.
            </p>
            {keyInfo ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3.5 py-3">
                <span className="font-mono text-sm text-foreground">{keyInfo.hint}</span>
                <Button variant="outline" onClick={removeKey} disabled={busy !== null}>
                  {busy === "remove" ? "Removing…" : "Remove key"}
                </Button>
              </div>
            ) : null}
            <form onSubmit={saveKey} className="mt-4 flex flex-col gap-3 sm:flex-row">
              <label htmlFor="api-key" className="sr-only">
                Anthropic API key
              </label>
              <input
                id="api-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={keyInfo ? "Paste a new key to replace it" : "sk-ant-api03-…"}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                className={`${inputClass} font-mono text-sm`}
              />
              <Button type="submit" disabled={!key || busy !== null} className="sm:w-40">
                {busy === "save" ? "Checking…" : keyInfo ? "Replace key" : "Save key"}
              </Button>
            </form>
          </section>

          <section className="mt-6 rounded-2xl border border-border bg-surface/40 p-5" aria-labelledby="plan-title">
            <div className="flex items-center gap-2">
              <Building2 className="size-4 text-faint" aria-hidden="true" />
              <h2 id="plan-title" className="font-medium text-foreground">
                Company plan
              </h2>
            </div>
            {props.plan === "company" ? (
              <p className="mt-1 text-sm text-muted">
                You have the company plan: up to ${props.monthlyCapUsd.toFixed(2)} of AI usage a month, paid by the administrator.
                {keyInfo ? " While your own key is saved, your runs use your key instead." : ""}
              </p>
            ) : (
              <>
                <p className="mt-1 text-sm text-muted">
                  No API key? The administrator can give you a monthly AI allowance instead.
                  {props.adminContact ? (
                    <>
                      {" "}
                      You can also email{" "}
                      <a href={`mailto:${props.adminContact}`} className="text-brand underline-offset-2 hover:underline">
                        {props.adminContact}
                      </a>
                      .
                    </>
                  ) : null}
                </p>
                <div className="mt-4">
                  {requestedAt ? (
                    <p className="flex items-center gap-2 text-sm text-foreground">
                      <Info className="size-4 text-faint" aria-hidden="true" />
                      Requested on {new Date(requestedAt).toLocaleDateString()}. The administrator will be in touch.
                    </p>
                  ) : (
                    <Button variant="outline" onClick={requestPlan} disabled={busy !== null || !props.companyPlanAvailable}>
                      {busy === "request" ? "Sending…" : "Request the company plan"}
                    </Button>
                  )}
                  {!props.companyPlanAvailable && !requestedAt && (
                    <p className="mt-2 text-xs text-faint">The company plan isn&apos;t offered on this server yet.</p>
                  )}
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
