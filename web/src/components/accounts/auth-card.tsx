import Link from "next/link";
import { Card } from "@/components/ui/card";
import { CandorMark } from "@/components/candor-mark";
import { HeroGlow } from "@/components/hero-glow";
import { instrumentSerif } from "@/lib/fonts";
import { BRAND } from "@/lib/brand";

/** The frame shared by every account page: same chrome as the dashboard sign-in. */
export function AuthCard({
  eyebrow,
  title,
  subtitle,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <main className="dot-bg relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-10">
      <HeroGlow />
      <div aria-hidden className="pointer-events-none absolute inset-0 z-[1] bg-background/55 backdrop-blur-[2px]" />
      <Card corner="br" elevated className="relative z-10 w-full max-w-md p-0">
        <div className="p-7 sm:p-9">
          <Link href="/welcome" className="flex w-fit items-center gap-2.5">
            <CandorMark size={30} />
            <span className="text-sm font-medium text-foreground">{BRAND.name}</span>
          </Link>
          <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.2em] text-muted">
            <span className="text-faint">//</span> {eyebrow}
          </p>
          <h1 className={`${instrumentSerif.className} mt-2 text-3xl leading-tight text-landing`}>{title}</h1>
          {subtitle ? <p className="mt-2 text-[15px] leading-relaxed text-muted">{subtitle}</p> : null}
          {children}
        </div>
      </Card>
    </main>
  );
}

export const inputClass =
  "h-12 w-full rounded-lg border border-border bg-background px-3.5 text-[15px] text-foreground outline-none transition-colors focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/30";

export function Field({
  id,
  label,
  hint,
  ...props
}: { id: string; label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="mt-5">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-foreground">
        {label}
      </label>
      <input id={id} name={id} className={inputClass} {...props} />
      {hint ? <p className="mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function FormError({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-4 text-sm text-red-500">
      {children}
    </p>
  );
}

export function FormNotice({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="status" className="mt-4 rounded-lg border border-border bg-background/60 px-3.5 py-3 text-sm text-foreground">
      {children}
    </p>
  );
}

export function NotEnabled() {
  return (
    <AuthCard eyebrow="accounts" title="Accounts aren't enabled" subtitle="This server runs Candor for a single owner.">
      <p className="mt-6 text-sm text-muted">
        <Link href="/dashboard-login" className="text-brand underline-offset-4 hover:underline">
          Go to the sign-in page
        </Link>
      </p>
    </AuthCard>
  );
}

/** POST JSON to an account endpoint; returns the parsed body and status. */
export async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "Could not reach the server." } };
  }
}
