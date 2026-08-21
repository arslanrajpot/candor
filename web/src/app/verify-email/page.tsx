import { Suspense } from "react";
import type { Metadata } from "next";
import { isMultiUser } from "@/lib/accounts/config.mjs";
import { NotEnabled } from "@/components/accounts/auth-card";
import { VerifyEmail } from "@/components/accounts/forms/verify-email";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Confirm your email" };

export default function Page() {
  if (!isMultiUser()) return <NotEnabled />;
  return (
    <Suspense>
      <VerifyEmail />
    </Suspense>
  );
}
