import type { LicenseModuleKey } from "@/lib/license-catalog";
import { MODULE_CATALOG } from "@/lib/license-catalog";
import { ALL, BUYERS, type Role } from "@/lib/nav";

// Every part of the platform the assistant can talk about, and who may hear about it. No database.
// `roles` follows the pages themselves: where a page shows someone only their own records, so does the answer.

export type AreaKey =
  | "today" | "spending" | "analytics" | "intake" | "requests" | "approvals" | "catalogs"
  | "suppliers" | "onboarding" | "risk" | "tprm" | "sourcing" | "contracts" | "orders" | "inventory" | "invoices"
  | "agents" | "policies" | "budgets"
  | "rules" | "people" | "questions" | "lists" | "codes" | "plan" | "connections" | "activity" | "developer";

type Area = {
  label: string; href: string; roles: Role[]; module?: LicenseModuleKey;
  /** What it's for, in two sentences at most. */
  what: string;
  /** Who looks after it, said to people who can't open it. */
  owner: "Procurement" | "an Admin";
};
const ADMIN: Role[] = ["ADMIN"], SIGNERS: Role[] = ["APPROVER", "PROCUREMENT", "ADMIN"];

export const AREAS: Record<AreaKey, Area> = {
  today: { label: "Home", href: "/home", roles: ALL, module: "INTAKE_TO_PO", owner: "Procurement", what: "Your home page. Say what you need at the top, start something new, see what needs you and how far your requests have got." },
  spending: { label: "Spending", href: "/home", roles: ALL, module: "INTAKE_TO_PO", owner: "Procurement", what: "What has been ordered, month by month, and which suppliers and categories it went to." },
  analytics: { label: "Analytics", href: "/analytics", roles: BUYERS, module: "INTAKE_TO_PO", owner: "Procurement", what: "Charts of spending, suppliers, requests, invoices and contracts for the last 3, 6 or 12 months, which you can download for Excel, PowerPoint or as a PDF." },
  intake: { label: "New request", href: "/intake", roles: ALL, module: "INTAKE_TO_PO", owner: "Procurement", what: "Where a purchase starts. You say what you need in your own words, answer what's missing, and see who approves it before you submit." },
  requests: { label: "Requisitions", href: "/requisitions", roles: ALL, module: "INTAKE_TO_PO", owner: "Procurement", what: "A request to buy something, also called a requisition. Quotes and the supplier are settled first, then it's approved and becomes an order." },
  approvals: { label: "My approvals", href: "/approvals", roles: ALL, module: "INTAKE_TO_PO", owner: "Procurement", what: "Everything waiting for your decision: purchase requests, changes to orders, and contracts." },
  catalogs: { label: "Catalogs", href: "/catalogs", roles: ALL, module: "INTAKE_TO_PO", owner: "an Admin", what: "Things you can order without asking for a quote, because the price is already agreed. Some are kept here, and some are the supplier's own shop." },
  suppliers: { label: "Suppliers", href: "/suppliers", roles: ALL, owner: "Procurement", what: "The companies you buy from, what you order from each, how well they deliver and how risky they are. Each one is approved before an order can go to them." },
  onboarding: { label: "Supplier onboarding", href: "/suppliers", roles: ALL, module: "SUPPLIER_RISK", owner: "Procurement", what: "How a new supplier is set up. They fill in their company, tax and bank details and send their documents through a private link, and Procurement approves them." },
  risk: { label: "Supplier risk", href: "/suppliers", roles: ALL, module: "SUPPLIER_RISK", owner: "Procurement", what: "A rating from low to critical for each supplier, worked out from what they declared, their documents, their country and any problems on record." },
  tprm: { label: "Third-party risk", href: "/risk", roles: BUYERS, module: "TPRM", owner: "Procurement", what: "Looking closely at the companies you depend on: how much harm each could do, what they say about how they work, what falls short, and who puts it right by when." },
  sourcing: { label: "Sourcing", href: "/sourcing", roles: BUYERS, module: "SOURCING", owner: "Procurement", what: "Asking several suppliers to quote for the same thing, comparing what they send, and choosing one." },
  contracts: { label: "Contracts", href: "/contracts", roles: SIGNERS, module: "CONTRACTS", owner: "Procurement", what: "Agreements with suppliers, from the first draft through negotiation, approval and signing, to the day they end or renew." },
  orders: { label: "Purchase orders", href: "/purchase-orders", roles: ALL, module: "INTAKE_TO_PO", owner: "Procurement", what: "What is sent to a supplier once a request is approved. It says what you're buying, for how much, and when it's due." },
  inventory: { label: "Inventory", href: "/inventory", roles: ALL, module: "INTAKE_TO_PO", owner: "Procurement", what: "Where you say what arrived. Each time you do, it gets a receipt with its own number, marked fully received, partially received or voided." },
  invoices: { label: "Invoices", href: "/invoices", roles: BUYERS, module: "INVOICING", owner: "Procurement", what: "Bills from suppliers. Each one is checked against its order and what was delivered before anyone is asked to pay it." },
  agents: { label: "Agents", href: "/agents", roles: BUYERS, module: "AGENTS", owner: "Procurement", what: "Assistants that do routine work on their own, such as inviting suppliers, chasing deliveries and comparing quotes. You decide how much they may do without asking." },
  policies: { label: "Policies", href: "/policies", roles: BUYERS, module: "INTAKE_TO_PO", owner: "an Admin", what: "Rules that apply to every request, such as approving small purchases straight away or sending large ones out for quotes." },
  budgets: { label: "Budgets", href: "/budgets", roles: BUYERS, module: "INTAKE_TO_PO", owner: "an Admin", what: "How much may be spent over a period, on everything or on one department, cost centre or category. Requests are checked against them." },
  rules: { label: "Approval rules", href: "/settings?tab=rules", roles: ADMIN, module: "INTAKE_TO_PO", owner: "an Admin", what: "Who approves a purchase request, by amount, supplier, chart of accounts, account code, category and more. They're checked from the top, and the first one that fits is used. Other rules can stop a request, warn the requester or keep people informed." },
  people: { label: "People", href: "/settings?tab=people", roles: ADMIN, owner: "an Admin", what: "Who can sign in, and what each person can do." },
  questions: { label: "Questions", href: "/settings?tab=questions", roles: ADMIN, owner: "an Admin", what: "Anything you want to know that the standard request and supplier forms don't ask." },
  lists: { label: "Lists", href: "/settings?tab=lists", roles: ADMIN, owner: "an Admin", what: "The choices people get on forms, such as categories, departments, cost centres and delivery addresses." },
  codes: { label: "Chart of accounts", href: "/settings?tab=codes", roles: ADMIN, owner: "an Admin", what: "The codes from your accounts that each purchase is booked to. Requesters choose the chart first, then its codes. They carry through to the order and the invoice, and each one can have its own reviewers." },
  plan: { label: "Your plan", href: "/settings?tab=general", roles: ADMIN, owner: "an Admin", what: "Your workspace's name, what your plan includes, how many seats are used, and how soon approvers are reminded." },
  connections: { label: "Connections", href: "/integrations", roles: BUYERS, owner: "an Admin", what: "Links to your other systems: procurement suites such as Coupa and SAP Ariba, ERPs such as NetSuite and SAP, accounting in QuickBooks, Xero or Tally, and news in Slack or Teams." },
  activity: { label: "Activity", href: "/history", roles: BUYERS, owner: "Procurement", what: "A record of who did what and when, which you can search and download." },
  developer: { label: "Developer", href: "/developer", roles: ADMIN, owner: "an Admin", what: "Access for your other systems to read and add records here, with instructions for whoever connects them." },
};
export const AREA_KEYS = Object.keys(AREAS) as [AreaKey, ...AreaKey[]];

export type Who = { role: string; modules: readonly string[] };
export const isBuyer = (role: string) => role === "PROCUREMENT" || role === "ADMIN";

/** "plan": the workspace doesn't have it. "role": they do, but not this person. Pure. */
export function access(area: AreaKey, who: Who): "yes" | "plan" | "role" {
  const a = AREAS[area];
  // Contracts can be waiting for someone whose workspace has no purchase requests.
  if (a.module && !who.modules.includes(a.module) && !(area === "approvals" && who.modules.includes("CONTRACTS") && who.role !== "REQUESTOR")) return "plan";
  return (a.roles as string[]).includes(who.role) ? "yes" : "role";
}
export const openAreas = (who: Who) => AREA_KEYS.filter(k => access(k, who) === "yes");

/** What's said instead of an answer. It gives away nothing about what's behind the door. */
export function refusal(area: AreaKey, who: Who, admins: string[] = []): string {
  const a = AREAS[area];
  if (access(area, who) === "plan") return `${a.label} ${a.label.endsWith("s") && !["Sourcing"].includes(a.label) ? "aren't" : "isn't"} part of your workspace's plan${a.module ? `. It comes with "${MODULE_CATALOG[a.module].label}"` : ""}.`;
  const names = a.owner === "an Admin" && admins.length ? `: ${admins.slice(0, 3).join(", ").replace(/, ([^,]*)$/, " or $1")}` : "";
  const them = a.label.endsWith("s") ? "them" : "it", name = /^[A-Z][a-z]/.test(a.label) ? a.label.charAt(0).toLowerCase() + a.label.slice(1) : a.label;
  return `Your account can't open ${name}. ${a.owner === "an Admin" ? "An Admin looks" : "Procurement looks"} after ${them}, so ask them${names}.`;
}

/** Which area a page belongs to. Pure. */
export function areaOfPage(path: string, tab?: string | null): AreaKey | null {
  if (path.startsWith("/settings")) return ({ people: "people", rules: "rules", groups: "rules", questions: "questions", lists: "lists", codes: "codes", catalogs: "catalogs" } as Record<string, AreaKey>)[tab ?? ""] ?? "plan";
  if (path === "/home") return "today";
  const at = path.split("/")[1] ?? "";
  return ({ analytics: "analytics", intake: "intake", requisitions: "requests", approvals: "approvals", catalogs: "catalogs", suppliers: "suppliers", risk: "tprm", sourcing: "sourcing", contracts: "contracts", "purchase-orders": "orders", inventory: "inventory", invoices: "invoices", agents: "agents", policies: "policies", budgets: "budgets", integrations: "connections", history: "activity", developer: "developer" } as Record<string, AreaKey>)[at] ?? null;
}
const RECORD_PAGES = { requisitions: "request", "purchase-orders": "order", invoices: "invoice", suppliers: "supplier", risk: "supplier", sourcing: "sourcing", contracts: "contract" } as const;
/** The record whose page someone is on. Pure. */
export function recordOfPage(path: string) {
  const m = path.match(/^\/([a-z-]+)\/([0-9a-f]{8}-[0-9a-f-]{27})/);
  return m && Object.hasOwn(RECORD_PAGES, m[1]) ? { kind: RECORD_PAGES[m[1] as keyof typeof RECORD_PAGES], id: m[2] } : null;
}

const ON_RECORD: Record<string, string[]> = {
  request: ["Where is this now?", "Who still has to approve it?", "What happens next?"],
  order: ["Where is this order?", "When is it due?", "How do I record a delivery?"],
  invoice: ["Why is this on hold?", "When is it due?", "How do I approve an invoice?"],
  supplier: ["What do they still need to send?", "Why do they have this risk rating?", "What have we ordered from them?"],
  sourcing: ["Who has quoted so far?", "What happens next?", "How do I choose a supplier?"],
  contract: ["Where is this contract?", "When does it end?", "How do I get it signed?"],
};
const ON_AREA: Partial<Record<AreaKey, string[]>> = {
  today: ["What needs me today?", "How much have we spent this month?", "Where are my requests?"],
  analytics: ["How do I download a report?", "What does Analytics show?", "Who are our top suppliers?"],
  intake: ["How do I raise a request?", "Can one request have several items?", "Who approves what I buy?"],
  requests: ["Where are my requests?", "Which requests are waiting for approval?", "How do I raise a request?"],
  approvals: ["What's waiting for me?", "Who covers for me when I'm away?", "Who approves what I buy?"],
  catalogs: ["What's in the catalogs?", "How do I order from a catalog?", "What is a punchout catalog?"],
  suppliers: ["Which suppliers aren't approved yet?", "How do I add a supplier?", "How does supplier onboarding work?"],
  tprm: ["Which assessments need me?", "How do I assess a supplier?", "What is exposure?"],
  sourcing: ["What's out for quotes?", "Which quotes need a decision?", "How do I ask for quotes?"],
  contracts: ["Which contracts end soon?", "What's out for signature?", "How do I write a contract?"],
  orders: ["Which orders are late?", "What still has to be sent?", "How do I record a delivery?"],
  inventory: ["Show the latest receipts", "Where do I find a receipt?", "How do I void a receipt?"],
  invoices: ["Which invoices are on hold?", "What do we have to pay?", "How does invoice matching work?"],
  agents: ["What are the agents waiting for?", "What can the agents do?", "How do I change what agents may do alone?"],
  policies: ["What policies do we have?", "How do I approve small purchases automatically?", "How do I test a policy?"],
  budgets: ["How much budget is left?", "Which budgets are nearly used?", "What happens when we go over budget?"],
  people: ["Who has access?", "How do I invite someone?", "What can each role do?"],
  rules: ["What are our approval rules?", "How do I add an approval rule?", "How do I make an approval group?", "What happens if an approver doesn't answer?"],
  questions: ["Which extra questions do we ask?", "How do I add a question to the form?"],
  lists: ["What lists do we have?", "How do I add a category?"],
  codes: ["Which account codes do we have?", "How do I add account codes?", "How do I change or delete an account code?"],
  plan: ["What's in our plan?", "How many seats are left?", "What can I change in settings?"],
  connections: ["Which systems are connected?", "How do I connect another system?", "What goes to a connected system?"],
  activity: ["What changed today?", "How do I download the activity log?"],
  developer: ["Which systems have access?", "How do I connect to the API?"],
};

/** What to offer before anything has been asked, for this page and this person. Pure. */
export function starters(path: string, tab: string | null, who: Who): string[] {
  const record = recordOfPage(path), area = areaOfPage(path, tab), out: string[] = [];
  if (record && area === "tprm") return ["Where is their assessment?", "Why do they have this risk rating?", "How do I assess a supplier?"];
  if (record) return ON_RECORD[record.kind].filter(q => (isBuyer(who.role) || !/record a delivery/.test(q)) && (who.modules.includes("SUPPLIER_RISK") || !/risk|still need to send/.test(q)) && (who.modules.includes("INTAKE_TO_PO") || !/ordered/.test(q)));
  if (area && access(area, who) === "yes") out.push(...(ON_AREA[area] ?? []));
  if (area === "suppliers") return out.filter(q => who.modules.includes("SUPPLIER_RISK") || !/onboarding/.test(q));
  if (area === "today" && !isBuyer(who.role)) out.splice(1, 1, "Who approves what I buy?");
  return out.length ? out : who.modules.includes("INTAKE_TO_PO") ? ["Where are my requests?", "What needs me today?", "What can you help with?"] : ["What can you help with?", "Which suppliers aren't approved yet?"];
}
