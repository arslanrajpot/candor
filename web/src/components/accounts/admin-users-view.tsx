"use client";

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

type AdminUser = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  status: "unverified" | "active" | "disabled";
  plan: "none" | "company";
  monthlyCapUsd: number;
  subscriptionRequestedAt: string | null;
  hasOwnKey: boolean;
  spendThisMonthUsd: number;
  createdAt: string;
  lastLoginAt: string | null;
};

const STATUS_LABEL = { unverified: "Email not confirmed", active: "Active", disabled: "Disabled" } as const;

export function AdminUsersView({
  initialUsers,
  companyKeyConfigured,
  emailConfigured,
  defaultCap,
}: {
  initialUsers: AdminUser[];
  companyKeyConfigured: boolean;
  emailConfigured: boolean;
  defaultCap: number;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [caps, setCaps] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialUsers.map((u) => [u.id, String(u.monthlyCapUsd || defaultCap)])),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function update(id: string, changes: Record<string, unknown>) {
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error ?? "Could not update the user.");
      const list = await fetch("/api/admin/users").then((r) => r.json());
      setUsers(list.users);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const requests = users.filter((u) => u.subscriptionRequestedAt && u.plan !== "company");

  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="font-display text-2xl tracking-tight text-landing">Users</h1>
      <p className="mt-1 text-sm text-muted">
        {users.length} account{users.length === 1 ? "" : "s"}
        {requests.length > 0 ? ` · ${requests.length} waiting for the company plan` : ""}
      </p>

      {(!companyKeyConfigured || !emailConfigured) && (
        <div className="mt-5 space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-foreground">
          {!companyKeyConfigured && (
            <p className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
              No company API key is set (CANDOR_COMPANY_ANTHROPIC_API_KEY), so the company plan can be granted but runs on it will be refused.
            </p>
          )}
          {!emailConfigured && (
            <p className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
              Email isn&apos;t configured. Set CANDOR_BREVO_API_KEY and CANDOR_MAIL_FROM (Render&apos;s free plan blocks SMTP). Until then, confirmation and reset links are only written to the server log.
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-4 text-sm text-red-500">
          {error}
        </p>
      )}

      <div className="mt-6 overflow-x-auto rounded-2xl border border-border bg-surface/40">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-border text-xs uppercase tracking-wide text-faint">
            <tr>
              <th className="px-4 py-3 font-medium">User</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">AI access</th>
              <th className="px-4 py-3 font-medium">This month</th>
              <th className="px-4 py-3 font-medium">Monthly cap</th>
              <th className="px-4 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {users.map((u) => (
              <tr key={u.id} className={cn(u.subscriptionRequestedAt && u.plan !== "company" && "bg-brand-soft/40")}>
                <td className="px-4 py-3">
                  <div className="font-medium text-foreground">{u.name || "—"}</div>
                  <div className="text-xs text-muted">{u.email}</div>
                  {u.subscriptionRequestedAt && u.plan !== "company" && (
                    <div className="mt-1 text-xs font-medium text-brand">
                      Requested the company plan {new Date(u.subscriptionRequestedAt).toLocaleDateString()}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 text-muted">{u.role === "admin" ? "Administrator" : STATUS_LABEL[u.status]}</td>
                <td className="px-4 py-3 text-muted">
                  {u.role === "admin" ? "Server setup" : u.hasOwnKey ? "Own key" : u.plan === "company" ? "Company plan" : "None"}
                </td>
                <td className="px-4 py-3 tabular-nums text-muted">${u.spendThisMonthUsd.toFixed(2)}</td>
                <td className="px-4 py-3">
                  {u.role === "admin" ? (
                    <span className="text-faint">—</span>
                  ) : (
                    <label className="flex items-center gap-1 text-muted">
                      $
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={caps[u.id] ?? ""}
                        onChange={(e) => setCaps((c) => ({ ...c, [u.id]: e.target.value }))}
                        onBlur={() => {
                          if (u.plan === "company" && Number(caps[u.id]) !== u.monthlyCapUsd) update(u.id, { monthlyCapUsd: Number(caps[u.id]) });
                        }}
                        aria-label={`Monthly cap for ${u.email}`}
                        className="h-9 w-20 rounded-md border border-border bg-background px-2 text-sm text-foreground"
                      />
                    </label>
                  )}
                </td>
                <td className="px-4 py-3">
                  {u.role !== "admin" && (
                    <div className="flex justify-end gap-2">
                      {u.plan === "company" ? (
                        <Button variant="outline" disabled={busy === u.id} onClick={() => update(u.id, { plan: "none" })}>
                          Remove plan
                        </Button>
                      ) : (
                        <Button
                          disabled={busy === u.id || u.status !== "active"}
                          onClick={() => update(u.id, { plan: "company", monthlyCapUsd: Number(caps[u.id]) || defaultCap })}
                        >
                          Grant plan
                        </Button>
                      )}
                      {u.status === "disabled" ? (
                        <Button variant="ghost" disabled={busy === u.id} onClick={() => update(u.id, { status: "active" })}>
                          Enable
                        </Button>
                      ) : u.status === "active" ? (
                        <Button
                          variant="ghost"
                          disabled={busy === u.id}
                          onClick={() => window.confirm(`Disable ${u.email}? They'll be signed out.`) && update(u.id, { status: "disabled" })}
                        >
                          Disable
                        </Button>
                      ) : null}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-faint">
        The company plan pays for a user&apos;s AI runs from the company API key, up to their monthly cap. A user&apos;s own key, when saved, is used first.
      </p>
    </div>
  );
}
