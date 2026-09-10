import { LayoutDashboard, Compass, ListChecks, Send, Radar, BarChart3, FileText, Files, Settings, CalendarClock, Receipt, KeyRound, Users } from "lucide-react";
import { isAdminOnlyRoute } from "@/lib/accounts/routes.mjs";
import type { ComponentType, SVGProps } from "react";

// Single source of truth for the app's primary destinations — shared by the
// desktop sidebar and the mobile nav so they can never drift.
export type NavItem = {
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  chip?: string;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Today", icon: LayoutDashboard },
  { href: "/explore", label: "Explore", icon: Compass, chip: "New" },
  { href: "/scheduled-scans", label: "Scheduled scans", icon: CalendarClock },
  { href: "/pipeline", label: "Pipeline", icon: ListChecks },
  { href: "/followups", label: "Follow-ups", icon: Send },
  { href: "/portals", label: "Portals", icon: Radar },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/usage", label: "Usage", icon: Receipt },
  { href: "/cv", label: "CV", icon: FileText },
  { href: "/documents", label: "Documents", icon: Files },
  { href: "/config", label: "Config", icon: Settings },
];

// Multi-user mode only: every signed-in user's AI access page, and the
// admin's user management.
const ACCOUNT_ITEM: NavItem = { href: "/account", label: "AI access", icon: KeyRound };
const ADMIN_ITEM: NavItem = { href: "/admin", label: "Users", icon: Users };

export type NavAudience = { multiUser?: boolean; isAdmin?: boolean };

export function visibleNavItems(followupsEnabled: boolean, audience: NavAudience = {}): NavItem[] {
  let items = followupsEnabled ? NAV_ITEMS : NAV_ITEMS.filter((item) => item.href !== "/followups");
  if (!audience.multiUser) return items;
  if (!audience.isAdmin) items = items.filter((item) => !isAdminOnlyRoute(item.href));
  return [...items, ACCOUNT_ITEM, ...(audience.isAdmin ? [ADMIN_ITEM] : [])];
}

export function isActivePath(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}
