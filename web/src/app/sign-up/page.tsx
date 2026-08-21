import { Suspense } from "react";
import type { Metadata } from "next";
import { isMultiUser } from "@/lib/accounts/config.mjs";
import { NotEnabled } from "@/components/accounts/auth-card";
import { SignUpForm } from "@/components/accounts/forms/sign-up-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Create an account" };

export default function Page() {
  if (!isMultiUser()) return <NotEnabled />;
  return (
    <Suspense>
      <SignUpForm />
    </Suspense>
  );
}
