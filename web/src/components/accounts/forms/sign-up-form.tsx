"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AuthCard, Field, FormError, FormNotice, postJson } from "@/components/accounts/auth-card";

const MIN = 10;

export function SignUpForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN) return setError(`Use at least ${MIN} characters for your password.`);
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    const { ok, data } = await postJson("/api/account/signup", { name, email, password });
    setBusy(false);
    if (ok) setDone(String(data.message ?? "Check your inbox."));
    else setError(String(data.error ?? "Could not create your account."));
  }

  if (done) {
    return (
      <AuthCard eyebrow="almost there" title="Check your email" subtitle={<>We sent a confirmation link to <strong className="text-foreground">{email}</strong>.</>}>
        <FormNotice>{done} The link works for 24 hours.</FormNotice>
        <p className="mt-6 text-sm text-muted">
          Already confirmed?{" "}
          <Link href="/sign-in" className="font-medium text-brand underline-offset-4 hover:underline">
            Sign in
          </Link>
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard eyebrow="create account" title="Start your job search workspace" subtitle="Free to sign up. Running AI evaluations needs your own Anthropic API key, or a plan from the administrator.">
      <form onSubmit={onSubmit} noValidate>
        <Field id="name" label="Your name" autoComplete="name" autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
        <Field id="email" label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="password" label="Password" type="password" autoComplete="new-password" required hint={`At least ${MIN} characters.`} value={password} onChange={(e) => setPassword(e.target.value)} />
        <Field id="confirm" label="Confirm password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <FormError>{error}</FormError>
        <Button type="submit" disabled={busy || !name || !email || !password || !confirm} className="mt-6 w-full rounded-full">
          {busy ? "Creating your account…" : "Create account"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/sign-in" className="font-medium text-brand underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}
