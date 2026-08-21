import { Suspense } from "react";
import type { Metadata } from "next";
import { isMultiUser } from "@/lib/accounts/config.mjs";
import { NotEnabled } from "@/components/accounts/auth-card";
import { SignInForm } from "@/components/accounts/forms/sign-in-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in" };

export default function Page() {
  if (!isMultiUser()) return <NotEnabled />;
  return (
    <Suspense>
      <SignInForm />
    </Suspense>
  );
}
