import type { AgentDef } from "@/lib/agents/runtime";
import type { LicenseModuleKey } from "@/lib/license-catalog";

// The whole path of a purchase, for the Agents page: what runs by rule, which agents work there, and what stays with people.

export type FlowStage = { key: AgentDef["stage"]; title: string; module: LicenseModuleKey; rules: string[]; people: string };
export const FLOW: FlowStage[] = [
  { key: "request", title: "Request and approval", module: "INTAKE_TO_PO", rules: ["Your rules and budgets decide who has to approve, or approve it outright", "Approvers are emailed, reminded, and escalated when they don't answer"], people: "Approve or turn down" },
  { key: "supplier", title: "Suppliers", module: "SUPPLIER_RISK", rules: ["A new supplier named in a request is onboarded while it's being approved", "Orders waiting for a supplier go out once you approve them", "Risk is scored again whenever something changes, and on schedule"], people: "Approve new suppliers" },
  { key: "sourcing", title: "Quotes", module: "SOURCING", rules: ["An approved request above your limit goes out for quotes", "Bidding closes on its deadline"], people: "Choose who wins" },
  { key: "contract", title: "Contracts", module: "CONTRACTS", rules: ["Expired contracts are closed on their end date"], people: "Approve and sign" },
  { key: "order", title: "Orders and delivery", module: "INTAKE_TO_PO", rules: ["Approved requests become orders and go to the supplier", "Whoever ordered is asked if it arrived"], people: "Agree to bigger orders" },
  { key: "invoice", title: "Invoices", module: "INVOICING", rules: ["Each invoice is checked against the order and the delivery", "If everything matches, it's cleared for payment when your settings allow"], people: "Settle what can't be matched, and pay" },
];
