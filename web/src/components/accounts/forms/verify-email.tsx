"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AuthCard, Field, FormError, postJson } from "@/components/accounts/auth-card";

/**
 * Confirming an address takes the link AND the password chosen at sign-up
 * (lib/accounts/users.mjs confirmEmail), so nobody can claim an account by
 * registering someone else's email first.
 */
export function VerifyEmail() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"form" | "done" | "dead">(token ? "form" : "dead");
  const [error, setError] = useState<string | null>(token ? null : "This confirmation link is incomplete.");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { ok, data } = await postJson("/api/account/verify", { token, password });
    if (ok) {
      setState("done");
      setTimeout(() => (window.location.href = "/"), 1200);
      return;
    }
    setBusy(false);
    setError(String(data.error ?? "This link didn't work."));
    if (data.code !== "wrong-password") setState("dead");
  }

  if (state === "done") {
    return <AuthCard eyebrow="confirmed" title="You're in" subtitle="Your email is confirmed. Opening your workspace…" />;
  }
  if (state === "dead") {
    return (
      <AuthCard eyebrow="confirm email" title="That link didn't work">
        <FormError>{error}</FormError>
        <p className="mt-6 text-sm text-muted">
          <Link href="/sign-in" className="font-medium text-brand underline-offset-4 hover:underline">
            Sign in
          </Link>{" "}
          and we&apos;ll offer to send a new link.
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard eyebrow="confirm email" title="Confirm your email" subtitle="Enter the password you chose when you signed up.">
      <form onSubmit={onSubmit} noValidate>
        <Field id="password" label="Password" type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
        <FormError>{error}</FormError>
        <Button type="submit" disabled={busy || !password} className="mt-6 w-full rounded-full">
          {busy ? "Confirming…" : "Confirm and sign in"}
        </Button>
      </form>
    </AuthCard>
  );
}
