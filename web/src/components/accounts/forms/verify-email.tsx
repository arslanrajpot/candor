"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AuthCard, FormError, postJson } from "@/components/accounts/auth-card";

export function VerifyEmail() {
  const params = useSearchParams();
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [error, setError] = useState<string | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return; // a link works once; don't spend it twice in dev's double effect
    sent.current = true;
    const token = params.get("token") ?? "";
    postJson("/api/account/verify", { token }).then(({ ok, data }) => {
      if (ok) {
        setState("done");
        setTimeout(() => (window.location.href = "/"), 1200);
      } else {
        setState("error");
        setError(String(data.error ?? "This link didn't work."));
      }
    });
  }, [params]);

  if (state === "done") {
    return <AuthCard eyebrow="confirmed" title="You're in" subtitle="Your email is confirmed. Opening your workspace…" />;
  }
  if (state === "error") {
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
  return <AuthCard eyebrow="confirm email" title="Confirming your email…" />;
}
