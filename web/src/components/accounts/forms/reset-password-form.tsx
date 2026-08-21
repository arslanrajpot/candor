"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AuthCard, Field, FormError, postJson } from "@/components/accounts/auth-card";

const MIN = 10;

export function ResetPasswordForm() {
  const params = useSearchParams();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN) return setError(`Use at least ${MIN} characters.`);
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    const { ok, data } = await postJson("/api/account/reset", { token: params.get("token") ?? "", password });
    if (ok) {
      window.location.href = "/";
      return;
    }
    setBusy(false);
    setError(String(data.error ?? "Could not reset your password."));
  }

  return (
    <AuthCard eyebrow="password reset" title="Choose a new password" subtitle="You'll be signed out of every other device.">
      <form onSubmit={onSubmit} noValidate>
        <Field id="password" label="New password" type="password" autoComplete="new-password" autoFocus required hint={`At least ${MIN} characters.`} value={password} onChange={(e) => setPassword(e.target.value)} />
        <Field id="confirm" label="Confirm new password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <FormError>{error}</FormError>
        <Button type="submit" disabled={busy || !password || !confirm} className="mt-6 w-full rounded-full">
          {busy ? "Saving…" : "Save new password"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        <Link href="/forgot-password" className="font-medium text-brand underline-offset-4 hover:underline">
          Need a new link?
        </Link>
      </p>
    </AuthCard>
  );
}
