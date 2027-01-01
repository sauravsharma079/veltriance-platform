import type { LicenseModuleKey } from "@/lib/license-catalog";

// The main menu: which pages there are, and who sees them. The assistant reads it too, so it never offers what the menu hides.

export type Role = "REQUESTOR" | "APPROVER" | "PROCUREMENT" | "ADMIN";
export const ALL: Role[] = ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"];
export const BUYERS: Role[] = ["PROCUREMENT", "ADMIN"];

// `module`: the license module that unlocks this page; omitted = always shown.
export type Page = { href: string; label: string; roles: Role[]; module?: LicenseModuleKey };

// Grouped by the job someone is doing, in the order a purchase moves.
export const MENU: { label: string; pages: Page[] }[] = [
  { label: "Today", pages: [{ href: "/dashboard", label: "Today", roles: ALL, module: "INTAKE_TO_PO" }] },
  { label: "Requests", pages: [
    { href: "/dashboard/requisitions", label: "Requisitions", roles: ALL, module: "INTAKE_TO_PO" },
    { href: "/dashboard/approvals", label: "My approvals", roles: ["APPROVER", "PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" },
    { href: "/dashboard/catalogs", label: "Catalogs", roles: ALL, module: "INTAKE_TO_PO" },
  ] },
  { label: "Suppliers", pages: [
    { href: "/dashboard/suppliers", label: "Suppliers", roles: ALL },
    { href: "/dashboard/risk", label: "Third-party risk", roles: BUYERS, module: "TPRM" },
    { href: "/dashboard/sourcing", label: "Sourcing", roles: BUYERS, module: "SOURCING" },
    { href: "/dashboard/contracts", label: "Contracts", roles: BUYERS, module: "CONTRACTS" },
  ] },
  { label: "Orders", pages: [
    { href: "/dashboard/purchase-orders", label: "Purchase orders", roles: BUYERS, module: "INTAKE_TO_PO" },
    { href: "/dashboard/invoices", label: "Invoices", roles: BUYERS, module: "INVOICING" },
  ] },
  { label: "Controls", pages: [
    { href: "/dashboard/agents", label: "Agents", roles: BUYERS, module: "AGENTS" },
    { href: "/dashboard/policies", label: "Policies", roles: BUYERS, module: "INTAKE_TO_PO" },
    { href: "/dashboard/budgets", label: "Budgets", roles: BUYERS, module: "INTAKE_TO_PO" },
  ] },
  { label: "Settings", pages: [
    { href: "/dashboard/admin", label: "Workspace", roles: ["ADMIN"] },
    { href: "/dashboard/integrations", label: "Connections", roles: BUYERS },
    { href: "/dashboard/history", label: "Activity", roles: BUYERS },
    { href: "/dashboard/developer", label: "Developer", roles: ["ADMIN"] },
  ] },
];

export const menuFor = (role: Role, modules: LicenseModuleKey[]) =>
  MENU.map(a => ({ ...a, pages: a.pages.filter(p => p.roles.includes(role) && (!p.module || modules.includes(p.module))) })).filter(a => a.pages.length > 0);
