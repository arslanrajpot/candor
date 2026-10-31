import { LayoutDashboard, Compass, ListChecks, Send, Radar, BarChart3, FileText, Files, Settings, CalendarClock, Receipt, KeyRound, Users } from "lucide-react";
import { isAdminOnlyRoute } from "@/lib/accounts/routes.mjs";
import type { ComponentType, SVGProps } from "react";

// Single source of truth for the app's primary destinations — shared by the
// desktop sidebar and the mobile nav so they can never drift.
export type NavGroup = "main" | "find" | "materials" | "insights" | "settings";

export type NavItem = {
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  group: NavGroup;
  chip?: string;
};

// Grouped by what you're doing, so related pages sit together under a heading
// instead of thirteen links in one column.
export const NAV_GROUP_LABELS: Record<NavGroup, string | null> = {
  main: null,
  find: "Find jobs",
  materials: "Your materials",
  insights: "Insights",
  settings: "Settings",
};
const GROUP_ORDER: NavGroup[] = ["main", "find", "materials", "insights", "settings"];

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Today", icon: LayoutDashboard, group: "main" },
  { href: "/pipeline", label: "Pipeline", icon: ListChecks, group: "main" },
  { href: "/followups", label: "Follow-ups", icon: Send, group: "main" },
  { href: "/explore", label: "Search jobs", icon: Compass, group: "find" },
  { href: "/scheduled-scans", label: "Scheduled scans", icon: CalendarClock, group: "find" },
  { href: "/portals", label: "Companies watched", icon: Radar, group: "find" },
  { href: "/cv", label: "CV & profile", icon: FileText, group: "materials" },
  { href: "/documents", label: "Documents", icon: Files, group: "materials" },
  { href: "/analytics", label: "Analytics", icon: BarChart3, group: "insights" },
  { href: "/usage", label: "AI spending", icon: Receipt, group: "insights" },
  { href: "/config", label: "Preferences", icon: Settings, group: "settings" },
];

// Multi-user mode only: every signed-in user's AI access page, and the
// admin's user management.
const ACCOUNT_ITEM: NavItem = { href: "/account", label: "AI access", icon: KeyRound, group: "settings" };
const ADMIN_ITEM: NavItem = { href: "/admin", label: "Users", icon: Users, group: "settings" };

export type NavAudience = { multiUser?: boolean; isAdmin?: boolean };

export function visibleNavItems(followupsEnabled: boolean, audience: NavAudience = {}): NavItem[] {
  let items = followupsEnabled ? NAV_ITEMS : NAV_ITEMS.filter((item) => item.href !== "/followups");
  if (!audience.multiUser) return items;
  if (!audience.isAdmin) items = items.filter((item) => !isAdminOnlyRoute(item.href));
  return [...items, ACCOUNT_ITEM, ...(audience.isAdmin ? [ADMIN_ITEM] : [])];
}

/** The visible items as headed sections, in order; empty sections are dropped. */
export function groupedNavItems(items: NavItem[]): { group: NavGroup; label: string | null; items: NavItem[] }[] {
  return GROUP_ORDER.map((group) => ({ group, label: NAV_GROUP_LABELS[group], items: items.filter((i) => i.group === group) })).filter(
    (g) => g.items.length > 0,
  );
}

export function isActivePath(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}
