import type { LicenseModuleKey } from "@/lib/license-catalog";

// The main menu: which pages there are, and who sees them. The assistant reads it too, so it never offers what the menu hides.

export type Role = "REQUESTOR" | "APPROVER" | "PROCUREMENT" | "ADMIN";
export const ALL: Role[] = ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"];
export const BUYERS: Role[] = ["PROCUREMENT", "ADMIN"];

// `module`: the license module that unlocks this page; omitted = always shown.
export type Page = { href: string; label: string; roles: Role[]; module?: LicenseModuleKey };

// Grouped by the job someone is doing, in the order a purchase moves.
export const MENU: { label: string; pages: Page[] }[] = [
  { label: "Home", pages: [{ href: "/home", label: "Home", roles: ALL, module: "INTAKE_TO_PO" }] },
  { label: "Requests", pages: [
    { href: "/requisitions", label: "Requisitions", roles: ALL, module: "INTAKE_TO_PO" },
    { href: "/approvals", label: "My approvals", roles: ["APPROVER", "PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" },
    { href: "/catalogs", label: "Catalogs", roles: ALL, module: "INTAKE_TO_PO" },
  ] },
  { label: "Suppliers", pages: [
    { href: "/suppliers", label: "Suppliers", roles: ALL },
    { href: "/risk", label: "Third-party risk", roles: BUYERS, module: "TPRM" },
    { href: "/sourcing", label: "Sourcing", roles: BUYERS, module: "SOURCING" },
    { href: "/contracts", label: "Contracts", roles: BUYERS, module: "CONTRACTS" },
  ] },
  { label: "Orders", pages: [
    { href: "/purchase-orders", label: "Purchase orders", roles: ALL, module: "INTAKE_TO_PO" }, // requesters see their own
    { href: "/inventory", label: "Inventory", roles: ALL, module: "INTAKE_TO_PO" },
    { href: "/invoices", label: "Invoices", roles: BUYERS, module: "INVOICING" },
  ] },
  { label: "Analytics", pages: [{ href: "/analytics", label: "Analytics", roles: BUYERS, module: "INTAKE_TO_PO" }] },
  { label: "Controls", pages: [
    { href: "/agents", label: "Agents", roles: BUYERS, module: "AGENTS" },
    { href: "/policies", label: "Policies", roles: BUYERS, module: "INTAKE_TO_PO" },
    { href: "/budgets", label: "Budgets", roles: BUYERS, module: "INTAKE_TO_PO" },
  ] },
  { label: "Settings", pages: [
    { href: "/settings", label: "Workspace", roles: ["ADMIN"] },
    { href: "/integrations", label: "Connections", roles: BUYERS },
    { href: "/history", label: "Activity", roles: BUYERS },
    { href: "/developer", label: "Developer", roles: ["ADMIN"] },
  ] },
];

export const menuFor = (role: Role, modules: LicenseModuleKey[]) =>
  MENU.map(a => ({ ...a, pages: a.pages.filter(p => p.roles.includes(role) && (!p.module || modules.includes(p.module))) })).filter(a => a.pages.length > 0);

/** A page of the signed-in app, as opposed to a supplier's portal, an emailed link or the sign-in pages. */
const FIRST = new Set(["intake", ...MENU.flatMap(a => a.pages.map(p => p.href.split(/[/?]/)[1]))]);
export const isAppPage = (path: string) => FIRST.has(path.split("/")[1]);
