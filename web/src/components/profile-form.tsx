"use client";

import { useEffect, useState } from "react";
import { UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/accounts/auth-card";
import { useAccess } from "@/components/access-provider";

// The profile every evaluation scores against (config/profile.yml): target
// roles, pay, location and work rights, and hard rules. It could only be set by
// chatting with the assistant, which needs working AI access; this form writes
// the same keys through the same merge-safe /api/profile writer.

type Values = {
  name: string;
  location: string;
  roles: string[];
  compMin: number | null;
  compMax: number | null;
  compRangeText: string;
  currency: string;
  remote: string;
  compFloor: number | null;
  authorizedIn: string[];
  needsSponsorship: boolean;
  dealbreakers: string[];
};

const WORK_MODES = ["Remote", "Hybrid", "On-site", "Remote or hybrid", "Open to anything"];
const splitList = (text: string, sep: RegExp) => text.split(sep).map((s) => s.trim()).filter(Boolean);
const toNumber = (text: string) => {
  const n = Number(String(text).replace(/[, ]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export function ProfileForm() {
  const { isAdmin, multiUser } = useAccess();
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [roles, setRoles] = useState("");
  const [compMin, setCompMin] = useState("");
  const [compMax, setCompMax] = useState("");
  const [rangeText, setRangeText] = useState("");
  const [currency, setCurrency] = useState("");
  const [remote, setRemote] = useState("");
  const [compFloor, setCompFloor] = useState("");
  const [authorizedIn, setAuthorizedIn] = useState("");
  const [needsSponsorship, setNeedsSponsorship] = useState(false);
  const [dealbreakers, setDealbreakers] = useState("");
  const [alsoScan, setAlsoScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  // Scan targets are the owner's (Portals); with accounts only the admin has them.
  const canSetScans = !multiUser || isAdmin;

  useEffect(() => {
    fetch("/api/profile")
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as Partial<Values> & { error?: string };
        if (!r.ok) throw new Error(data.error || "Couldn't load your profile.");
        setName(data.name ?? "");
        setLocation(data.location ?? "");
        setRoles((data.roles ?? []).join(", "));
        setCompMin(data.compMin ? String(data.compMin) : "");
        setCompMax(data.compMax ? String(data.compMax) : "");
        setRangeText(data.compRangeText ?? "");
        setCurrency(data.currency ?? "");
        setRemote(data.remote ?? "");
        setCompFloor(data.compFloor ? String(data.compFloor) : "");
        setAuthorizedIn((data.authorizedIn ?? []).join(", "));
        setNeedsSponsorship(data.needsSponsorship === true);
        setDealbreakers((data.dealbreakers ?? []).join("\n"));
        setLoaded(true);
      })
      .catch((err: Error) => setLoadError(err.message));
  }, []);

  const min = toNumber(compMin);
  const max = toNumber(compMax);
  const rangeProblem = min !== undefined && max !== undefined && min > max ? "The lowest salary can't be above the highest." : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (rangeProblem) return;
    setBusy(true);
    setMessage(null);
    const roleList = splitList(roles, /[,\n]/).slice(0, 6);
    const patch = {
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(location.trim() ? { location: location.trim() } : {}),
      ...(roleList.length ? { roles: roleList } : {}),
      ...(min !== undefined && max !== undefined ? { compMin: min, compMax: max } : {}),
      ...(currency.trim() ? { currency: currency.trim().toUpperCase() } : {}),
      ...(remote ? { remote } : {}),
      ...(toNumber(compFloor) !== undefined ? { compFloor: toNumber(compFloor) } : {}),
      authorizedIn: splitList(authorizedIn, /[,\n]/).slice(0, 10),
      needsSponsorship,
      dealbreakers: splitList(dealbreakers, /\n/).slice(0, 15),
    };
    try {
      const res = await fetch("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't save your profile.");
      if (alsoScan && canSetScans && roleList.length) {
        const scan = await fetch("/api/portals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ roles: roleList }) });
        if (!scan.ok) {
          const d = await scan.json().catch(() => ({}));
          setMessage({ kind: "error", text: `Profile saved, but your scan roles weren't updated: ${d.error || "the scanner settings couldn't be written"}.` });
          window.dispatchEvent(new CustomEvent("co-onboarding-changed"));
          return;
        }
      }
      window.dispatchEvent(new CustomEvent("co-onboarding-changed"));
      setMessage({ kind: "ok", text: alsoScan && canSetScans ? "Saved. Evaluations and your scans now use these roles." : "Saved. New evaluations use this profile." });
    } catch (err) {
      setMessage({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto mt-2 max-w-6xl px-6 pb-12" aria-labelledby="profile-title">
      <div className="rounded-2xl border border-border bg-surface/40 p-5">
        <div className="flex items-center gap-2">
          <UserRound className="size-4 text-faint" aria-hidden="true" />
          <h2 id="profile-title" className="font-medium text-foreground">
            Profile
          </h2>
        </div>
        <p className="mt-1 text-sm text-muted">What every evaluation scores you against: the roles you want, pay, where you can work, and your hard rules.</p>

        {loadError ? (
          <p role="alert" className="mt-4 text-sm text-red-500">
            {loadError}
          </p>
        ) : !loaded ? (
          <p className="mt-4 text-sm text-muted">Loading your profile…</p>
        ) : (
          <form onSubmit={save} className="mt-5 grid gap-5" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="profile-name" label="Name" value={name} onChange={setName} autoComplete="name" />
              <Field id="profile-location" label="Where you live" value={location} onChange={setLocation} placeholder="Lahore, Pakistan" autoComplete="address-level2" />
            </div>

            <Field id="profile-roles" label="Target roles" hint="Up to 6, separated by commas." value={roles} onChange={setRoles} placeholder="Senior AI Engineer, Full-Stack Engineer" />

            <fieldset className="grid gap-4 sm:grid-cols-4">
              <legend className="mb-1.5 text-sm font-medium text-foreground">Salary</legend>
              <Field id="profile-comp-min" label="Target from" value={compMin} onChange={setCompMin} inputMode="numeric" placeholder="60000" />
              <Field id="profile-comp-max" label="Target to" value={compMax} onChange={setCompMax} inputMode="numeric" placeholder="90000" />
              <Field id="profile-currency" label="Currency" value={currency} onChange={setCurrency} placeholder="USD" />
              <Field id="profile-comp-floor" label="Walk-away minimum" hint="Lower offers are stopped." value={compFloor} onChange={setCompFloor} inputMode="numeric" />
              {rangeProblem ? (
                <p role="alert" className="text-sm text-red-500 sm:col-span-4">
                  {rangeProblem}
                </p>
              ) : rangeText && !compMin && !compMax ? (
                <p className="text-xs text-faint sm:col-span-4">Currently saved as &ldquo;{rangeText}&rdquo;. Enter numbers above to replace it.</p>
              ) : null}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="profile-remote" className="mb-1.5 block text-sm font-medium text-foreground">
                  How you want to work
                </label>
                <select id="profile-remote" value={remote} onChange={(e) => setRemote(e.target.value)} className={inputClass}>
                  <option value="">Not set</option>
                  {[...new Set([...(remote && !WORK_MODES.includes(remote) ? [remote] : []), ...WORK_MODES])].map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </div>
              <Field id="profile-authorized" label="Allowed to work in" hint="Countries, separated by commas." value={authorizedIn} onChange={setAuthorizedIn} placeholder="Pakistan, United Arab Emirates" />
            </div>
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={needsSponsorship} onChange={(e) => setNeedsSponsorship(e.target.checked)} /> I need visa sponsorship for roles in other countries
            </label>

            <div>
              <label htmlFor="profile-dealbreakers" className="mb-1.5 block text-sm font-medium text-foreground">
                Dealbreakers
              </label>
              <textarea
                id="profile-dealbreakers"
                aria-describedby="profile-dealbreakers-hint"
                rows={3}
                value={dealbreakers}
                onChange={(e) => setDealbreakers(e.target.value)}
                placeholder={"No fully on-site roles\nNo gambling companies"}
                className={`${inputClass} h-auto py-2`}
              />
              <p id="profile-dealbreakers-hint" className="mt-1.5 text-xs text-muted">
                One per line. A posting that clearly breaks one is stopped before it&apos;s evaluated; you can still choose Evaluate anyway.
              </p>
            </div>

            {canSetScans ? (
              <label className="flex items-center gap-2 text-sm text-muted">
                <input type="checkbox" checked={alsoScan} onChange={(e) => setAlsoScan(e.target.checked)} /> Also make these roles my job-scan keywords (replaces the current keywords)
              </label>
            ) : null}

            {message ? (
              <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-red-500" : "text-sm text-brand"}>
                {message.text}
              </p>
            ) : null}
            <div>
              <Button type="submit" disabled={busy || Boolean(rangeProblem)}>
                {busy ? "Saving…" : "Save profile"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

function Field({
  id,
  label,
  hint,
  value,
  onChange,
  ...rest
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "id">) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-foreground">
        {label}
      </label>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={hint ? `${id}-hint` : undefined} className={inputClass} {...rest} />
      {hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
