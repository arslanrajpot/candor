"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AuthCard, Field, FormError, FormNotice, postJson } from "@/components/accounts/auth-card";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, data } = await postJson("/api/account/forgot", { email });
    setBusy(false);
    if (ok) setNotice(String(data.message));
    else setError(String(data.error ?? "Something went wrong."));
  }

  return (
    <AuthCard eyebrow="password reset" title="Forgot your password?" subtitle="Enter your account email and we'll send you a link to choose a new one.">
      <form onSubmit={onSubmit} noValidate>
        <Field id="email" label="Email" type="email" autoComplete="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
        <FormError>{error}</FormError>
        <FormNotice>{notice}</FormNotice>
        <Button type="submit" disabled={busy || !email} className="mt-6 w-full rounded-full">
          {busy ? "Sending…" : "Send reset link"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        <Link href="/sign-in" className="font-medium text-brand underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthCard>
  );
}
