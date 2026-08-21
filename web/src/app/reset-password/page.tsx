import { Suspense } from "react";
import type { Metadata } from "next";
import { isMultiUser } from "@/lib/accounts/config.mjs";
import { NotEnabled } from "@/components/accounts/auth-card";
import { ResetPasswordForm } from "@/components/accounts/forms/reset-password-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reset password" };

export default function Page() {
  if (!isMultiUser()) return <NotEnabled />;
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
