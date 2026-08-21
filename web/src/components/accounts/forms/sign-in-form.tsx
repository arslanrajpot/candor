"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AuthCard, Field, FormError, FormNotice, postJson } from "@/components/accounts/auth-card";
import { safeNextPath } from "@/lib/safe-redirect.mjs";

export function SignInForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setUnverified(false);
    setBusy(true);
    const { ok, data } = await postJson("/api/account/login", { email, password });
    if (ok) {
      // Full navigation so no pre-login page render is replayed from the router cache.
      window.location.href = safeNextPath(params.get("next"));
      return;
    }
    setBusy(false);
    setError(String(data.error ?? "Could not sign in."));
    setUnverified(data.code === "unverified");
  }

  async function resend() {
    setBusy(true);
    const { data } = await postJson("/api/account/resend", { email });
    setBusy(false);
    setError(null);
    setUnverified(false);
    setNotice(String(data.message ?? data.error ?? "Sent."));
  }

  return (
    <AuthCard eyebrow="sign in" title="Welcome back" subtitle="Sign in to your job-search workspace.">
      <form onSubmit={onSubmit} noValidate>
        <Field id="email" label="Email" type="email" autoComplete="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="password" label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="mt-2 text-right">
          <Link href="/forgot-password" className="text-sm text-brand underline-offset-4 hover:underline">
            Forgot your password?
          </Link>
        </div>
        <FormError>{error}</FormError>
        {unverified ? (
          <button type="button" onClick={resend} disabled={busy} className="mt-2 text-sm font-medium text-brand underline-offset-4 hover:underline">
            Send a new confirmation link
          </button>
        ) : null}
        <FormNotice>{notice}</FormNotice>
        <Button type="submit" disabled={busy || !email || !password} className="mt-6 w-full rounded-full">
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        New here?{" "}
        <Link href="/sign-up" className="font-medium text-brand underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthCard>
  );
}
