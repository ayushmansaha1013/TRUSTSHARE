export type AppRole = "user" | "organization" | "guest" | "admin";

export interface RoleMeta {
  id: AppRole;
  label: string;
  shortLabel: string;
  badge: string;
  badgeClass: string;
  description: string;
  homeRoute: string;
  demoEmail: string;
}

export const DEMO_PASSWORD = "TrustShare@2026";

export const ROLE_LIST: RoleMeta[] = [
  {
    id: "user",
    label: "Individual User",
    shortLabel: "Individual",
    badge: "INDIVIDUAL",
    badgeClass: "bg-sky-50 text-sky-700 border-sky-200",
    description: "Personal encrypted vault, temporary share links, invited teams & insights.",
    homeRoute: "/dashboard",
    demoEmail: "individual@trustshare.app",
  },
  {
    id: "organization",
    label: "Organization",
    shortLabel: "Organization",
    badge: "ORGANIZATION",
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
    description: "Create & manage workspaces, add members/guests, and share org files.",
    homeRoute: "/teams",
    demoEmail: "org@trustshare.app",
  },
  {
    id: "guest",
    label: "External User",
    shortLabel: "External",
    badge: "EXTERNAL",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    description: "Read-only portal for files explicitly shared with your email or guest teams.",
    homeRoute: "/shared",
    demoEmail: "external@trustshare.app",
  },
  {
    id: "admin",
    label: "Admin",
    shortLabel: "Admin",
    badge: "ADMIN",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    description: "Platform KPIs, 12-service health, user/role governance, SIEM & anomaly detection.",
    homeRoute: "/admin",
    demoEmail: "admin@trustshare.app",
  },
];

export function getRoleMeta(role?: string | null): RoleMeta {
  return ROLE_LIST.find((r) => r.id === role) || ROLE_LIST[0];
}

export function getHomeRoute(role?: string | null): string {
  return getRoleMeta(role).homeRoute;
}
