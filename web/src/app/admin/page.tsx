import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { companyApiKey, defaultMonthlyCapUsd, isMultiUser } from "@/lib/accounts/config.mjs";
import { listUsersForAdmin } from "@/lib/accounts/admin.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { isEmailConfigured } from "@/lib/accounts/mailer.mjs";
import { AdminUsersView } from "@/components/accounts/admin-users-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Users" };

export default function AdminPage() {
  if (!isMultiUser()) redirect("/");
  if (currentAccount()?.role !== "admin") redirect("/");
  return (
    <AdminUsersView
      initialUsers={listUsersForAdmin(accountsDb())}
      companyKeyConfigured={Boolean(companyApiKey())}
      emailConfigured={isEmailConfigured()}
      defaultCap={defaultMonthlyCapUsd()}
    />
  );
}
