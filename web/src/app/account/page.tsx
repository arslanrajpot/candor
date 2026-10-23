import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { adminContact, companyApiKey, isMultiUser } from "@/lib/accounts/config.mjs";
import { aiAccessOf } from "@/lib/accounts/plan.mjs";
import { apiKeyInfo, companySpendThisMonth } from "@/lib/accounts/keys.mjs";
import { accountsDb, currentAccount } from "@/lib/accounts/server";
import { AiAccessView } from "@/components/accounts/ai-access-view";
import { ProviderSection } from "@/components/accounts/provider-section";
import { AccountDataSection } from "@/components/accounts/account-data-section";
import { providerChoices, providerInfo } from "@/lib/accounts/ai-providers.mjs";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "AI access" };

export default function AccountPage() {
  if (!isMultiUser()) redirect("/config");
  const user = currentAccount();
  if (!user) redirect("/sign-in?next=/account");
  const db = accountsDb();
  const key = apiKeyInfo(db, user.id);
  return (
    <AiAccessView
      name={user.name}
      email={user.email}
      access={aiAccessOf(user, Boolean(key))}
      plan={user.plan}
      keyInfo={key}
      monthlyCapUsd={user.monthly_cap_usd}
      spendThisMonthUsd={companySpendThisMonth(db, user.id)}
      requestedAt={user.subscription_requested_at}
      companyPlanAvailable={Boolean(companyApiKey())}
      adminContact={adminContact()}
      hasEvaluationModel={Boolean(providerInfo(db, user.id))}
    >
      <ProviderSection choices={providerChoices(user.role === "admin")} initial={providerInfo(db, user.id)} />
      <AccountDataSection isAdmin={user.role === "admin"} />
    </AiAccessView>
  );
}
