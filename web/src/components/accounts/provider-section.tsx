"use client";

import { useMemo, useState } from "react";
import { Cpu, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/accounts/auth-card";

type Choice = { id: string; label: string; note: string; dataNote: string; keyUrl: string | null; custom: boolean };
type Current = { provider: string; label: string; baseUrl: string; model: string; keyHint: string; updatedAt: string } | null;
type Model = { id: string; name: string; free: boolean };

/**
 * "Evaluation model": run evaluations on an OpenAI-compatible provider the user
 * picks (OpenRouter's free models, NVIDIA, Gemini, Groq, DeepSeek, Qwen, Kimi…)
 * instead of Claude. CV tailoring and cover letters still use Claude.
 */
export function ProviderSection({ choices, initial }: { choices: Choice[]; initial: Current }) {
  const [current, setCurrent] = useState<Current>(initial);
  const [provider, setProvider] = useState(initial?.provider ?? "openrouter");
  const [baseUrl, setBaseUrl] = useState(initial?.provider === "custom" ? initial.baseUrl : "");
  const [key, setKey] = useState("");
  const [models, setModels] = useState<Model[] | null>(null);
  const [model, setModel] = useState(initial?.model ?? "");
  const [filter, setFilter] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const choice = choices.find((c) => c.id === provider) ?? choices[0];
  const hasSavedKeyHere = Boolean(current && current.provider === provider && (provider !== "custom" || current.baseUrl === baseUrl.replace(/\/+$/, "")));
  const anyFree = Boolean(models?.some((m) => m.free));

  const visibleModels = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (models ?? []).filter((m) => (!freeOnly || m.free) && (!q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)));
  }, [models, filter, freeOnly]);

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

  function changeProvider(id: string) {
    setProvider(id);
    setModels(null);
    setModel(current?.provider === id ? current.model : "");
    setFilter("");
    setFreeOnly(false);
    setMessage(null);
  }

  async function loadModels() {
    const data = await call("models", "/api/account/provider/models", "POST", { provider, baseUrl, key: key || undefined });
    if (!data) return;
    setModels(data.models);
    const list: Model[] = data.models;
    setFreeOnly(list.some((m) => m.free));
    if (!list.some((m) => m.id === model)) setModel((list.find((m) => m.free) ?? list[0])?.id ?? "");
  }

  async function save() {
    const data = await call("save", "/api/account/provider", "PUT", { provider, baseUrl, key: key || undefined, model });
    if (!data) return;
    setCurrent(data.current);
    setKey("");
    setMessage({ kind: "ok", text: `Tested and saved. Evaluations now run on ${data.current.model}.${data.note ? ` ${data.note}` : ""}` });
  }

  async function remove() {
    if (!window.confirm("Stop using this model for evaluations? Its saved key is deleted.")) return;
    const data = await call("remove", "/api/account/provider", "DELETE");
    if (!data) return;
    setCurrent(null);
    setModels(null);
    setModel("");
    setMessage({ kind: "ok", text: "Removed. Evaluations use Claude again." });
  }

  return (
    <section className="mt-6 rounded-2xl border border-border bg-surface/40 p-5" aria-labelledby="provider-title">
      <div className="flex items-center gap-2">
        <Cpu className="size-4 text-faint" aria-hidden="true" />
        <h2 id="provider-title" className="font-medium text-foreground">
          Evaluation model
        </h2>
      </div>
      <p className="mt-1 text-sm text-muted">
        Run job evaluations on another AI model, including free ones. CV tailoring, cover letters and the assistant still use Claude.
        These models answer from the posting and your CV without browsing, so reports are lighter than Claude&apos;s.
      </p>

      {current ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3.5 py-3">
          <div className="min-w-0 text-sm">
            <div className="font-medium text-foreground">
              Evaluations use <span className="font-mono">{current.model}</span>
            </div>
            <div className="text-muted">
              {current.label} · key {current.keyHint}
            </div>
          </div>
          <Button variant="outline" onClick={remove} disabled={busy !== null}>
            {busy === "remove" ? "Removing…" : "Stop using"}
          </Button>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4">
        <div>
          <label htmlFor="provider" className="mb-1.5 block text-sm font-medium text-foreground">
            Provider
          </label>
          <select id="provider" value={provider} onChange={(e) => changeProvider(e.target.value)} className={inputClass}>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-muted">
            {choice.note}{" "}
            {choice.keyUrl ? (
              <a href={choice.keyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-brand underline-offset-2 hover:underline">
                Get a key <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            ) : null}
          </p>
          <p className="mt-1 text-xs text-faint">{choice.dataNote}</p>
        </div>

        {choice.custom ? (
          <div>
            <label htmlFor="provider-url" className="mb-1.5 block text-sm font-medium text-foreground">
              Base URL
            </label>
            <input id="provider-url" type="url" placeholder="https://example.com/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className={`${inputClass} font-mono text-sm`} />
          </div>
        ) : null}

        <div>
          <label htmlFor="provider-key" className="mb-1.5 block text-sm font-medium text-foreground">
            API key
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="provider-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={hasSavedKeyHere ? `Saved (${current?.keyHint}). Paste a new key to replace it` : "Paste your key"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className={`${inputClass} font-mono text-sm`}
            />
            <Button variant="outline" onClick={loadModels} disabled={busy !== null || (!key && !hasSavedKeyHere)} className="sm:w-40">
              {busy === "models" ? "Loading…" : "Load models"}
            </Button>
          </div>
        </div>

        {models ? (
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="provider-model" className="block text-sm font-medium text-foreground">
                Model <span className="font-normal text-faint">({models.length} available)</span>
              </label>
              {anyFree ? (
                <label className="flex items-center gap-1.5 text-xs text-muted">
                  <input type="checkbox" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} /> Free only
                </label>
              ) : null}
            </div>
            <input
              type="search"
              placeholder="Filter models, e.g. nemotron, qwen, deepseek"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className={`${inputClass} mb-2 text-sm`}
              aria-label="Filter models"
            />
            <select id="provider-model" value={model} onChange={(e) => setModel(e.target.value)} size={Math.min(8, Math.max(3, visibleModels.length))} className={`${inputClass} h-auto py-1 font-mono text-sm`}>
              {visibleModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.free ? "🆓 " : ""}
                  {m.id}
                </option>
              ))}
            </select>
            {visibleModels.length === 0 ? <p className="mt-1.5 text-xs text-muted">No models match.</p> : null}
            {anyFree ? <p className="mt-1.5 text-xs text-faint">🆓 = free on this provider, within its daily limits.</p> : null}
          </div>
        ) : null}

        {message ? (
          <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-red-500" : "text-sm text-brand"}>
            {message.text}
          </p>
        ) : null}

        <div>
          <Button onClick={save} disabled={busy !== null || !model || (!key && !hasSavedKeyHere)}>
            {busy === "save" ? "Testing the model…" : "Test and use for evaluations"}
          </Button>
        </div>
      </div>
    </section>
  );
}
