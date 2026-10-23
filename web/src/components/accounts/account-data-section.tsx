"use client";

import { useState } from "react";
import { Download, KeyRound, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inputClass, postJson } from "@/components/accounts/auth-card";
import { clearPersonalStorage } from "@/lib/account-storage.mjs";

type Message = { kind: "ok" | "error"; text: string } | null;

/**
 * The account's own security and data: change the password, end every
 * session, take a copy of everything, or delete the account. Export and delete
 * are for regular accounts: the administrator's data is the service's own.
 */
export function AccountDataSection({ isAdmin }: { isAdmin: boolean }) {
  return (
    <section className="mt-6 rounded-2xl border border-border bg-surface/40 p-5" aria-labelledby="account-data-title">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-faint" aria-hidden="true" />
        <h2 id="account-data-title" className="font-medium text-foreground">
          Your account and data
        </h2>
      </div>
      <p className="mt-1 text-sm text-muted">
        Your CV, profile, reports and tracker are kept in your own private workspace. The service stores them, with every
        account&apos;s data, in a private repository the administrator controls, so they survive restarts. Deleted data can
        remain in that repository&apos;s history.
      </p>
      <ChangePassword />
      <SignOutEverywhere />
      {isAdmin ? (
        <p className="mt-5 text-sm text-muted">
          As the administrator your workspace is the service&apos;s own data folder, so it can&apos;t be exported or deleted from here.
        </p>
      ) : (
        <>
          <ExportData />
          <DeleteAccount />
        </>
      )}
    </section>
  );
}

function Status({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "mt-2 text-sm text-red-500" : "mt-2 text-sm text-brand"}>
      {message.text}
    </p>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const { ok, data } = await postJson("/api/account/password", { current, password: next });
    setBusy(false);
    if (!ok) return setMessage({ kind: "error", text: String(data.error ?? "Couldn't change the password.") });
    setCurrent("");
    setNext("");
    setMessage({ kind: "ok", text: "Password changed. You've been signed out everywhere else." });
  }

  return (
    <form onSubmit={submit} className="mt-5 border-t border-border pt-4" aria-labelledby="change-password-title">
      <h3 id="change-password-title" className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <KeyRound className="size-3.5 text-faint" aria-hidden="true" /> Change password
      </h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="current-password" className="mb-1.5 block text-xs text-muted">Current password</label>
          <input id="current-password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="new-password" className="mb-1.5 block text-xs text-muted">New password (at least 10 characters)</label>
          <input id="new-password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputClass} />
        </div>
      </div>
      <Button type="submit" variant="outline" className="mt-3" disabled={busy || !current || next.length < 10}>
        {busy ? "Saving…" : "Change password"}
      </Button>
      <Status message={message} />
    </form>
  );
}

function SignOutEverywhere() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function signOut() {
    if (!window.confirm("Sign out on every device, including this one?")) return;
    setBusy(true);
    try {
      const res = await fetch("/api/account/sessions", { method: "DELETE" });
      if (!res.ok) throw new Error();
      clearPersonalStorage([window.localStorage, window.sessionStorage]);
      window.location.href = "/sign-in";
    } catch {
      setBusy(false);
      setMessage({ kind: "error", text: "Couldn't sign out everywhere. Try again." });
    }
  }

  return (
    <div className="mt-5 border-t border-border pt-4">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <LogOut className="size-3.5 text-faint" aria-hidden="true" /> Sign out everywhere
      </h3>
      <p className="mt-1 text-sm text-muted">Ends every session, so an account left signed in on another computer stops working.</p>
      <Button type="button" variant="outline" className="mt-3" onClick={signOut} disabled={busy}>
        {busy ? "Signing out…" : "Sign out everywhere"}
      </Button>
      <Status message={message} />
    </div>
  );
}

function ExportData() {
  return (
    <div className="mt-5 border-t border-border pt-4">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <Download className="size-3.5 text-faint" aria-hidden="true" /> Download your data
      </h3>
      <p className="mt-1 text-sm text-muted">One file with your account details and every file in your workspace: CV, profile, reports, tracker and generated CVs.</p>
      <a
        href="/api/account/export"
        download
        className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:border-brand/40 hover:text-brand"
      >
        <Download className="size-4" aria-hidden="true" /> Download
      </a>
    </div>
  );
}

function DeleteAccount() {
  const [password, setPassword] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const { ok, data } = await postJson("/api/account/delete", { password });
    if (!ok) {
      setBusy(false);
      return setMessage({ kind: "error", text: String(data.error ?? "Couldn't delete the account.") });
    }
    clearPersonalStorage([window.localStorage, window.sessionStorage]);
    window.location.href = "/welcome";
  }

  return (
    <form onSubmit={submit} className="mt-5 border-t border-border pt-4" aria-labelledby="delete-account-title">
      <h3 id="delete-account-title" className="flex items-center gap-1.5 text-sm font-medium text-red-600 dark:text-red-400">
        <Trash2 className="size-3.5" aria-hidden="true" /> Delete account
      </h3>
      <p className="mt-1 text-sm text-muted">
        Permanently removes your account, saved keys and everything in your workspace. Download your data first if you want a copy.
      </p>
      <div className="mt-3 max-w-sm">
        <label htmlFor="delete-password" className="mb-1.5 block text-xs text-muted">Your password</label>
        <input id="delete-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-muted">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I understand this can&apos;t be undone.
      </label>
      <Button type="submit" variant="outline" className="mt-3 border-red-500/40 text-red-600 hover:bg-red-500/10 dark:text-red-400" disabled={busy || !password || !sure}>
        {busy ? "Deleting…" : "Delete my account"}
      </Button>
      <Status message={message} />
    </form>
  );
}
