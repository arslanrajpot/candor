import { Suspense } from "react";
import type { Metadata } from "next";
import { isMultiUser } from "@/lib/accounts/config.mjs";
import { NotEnabled } from "@/components/accounts/auth-card";
import { ForgotPasswordForm } from "@/components/accounts/forms/forgot-password-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Forgot password" };

export default function Page() {
  if (!isMultiUser()) return <NotEnabled />;
  return (
    <Suspense>
      <ForgotPasswordForm />
    </Suspense>
  );
}
