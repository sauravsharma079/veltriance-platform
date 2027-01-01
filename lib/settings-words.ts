// What the Settings pages say and offer. No database, so the browser can use it too.

export const ROLES = {
  REQUESTOR: { label: "Requester", can: "Asks for purchases and follows their own" },
  APPROVER: { label: "Approver", can: "Also approves requests sent to them" },
  PROCUREMENT: { label: "Procurement", can: "Also manages suppliers, orders, contracts and invoices" },
  ADMIN: { label: "Admin", can: "Everything, including these settings" },
} as const;
export type RoleKey = keyof typeof ROLES;
export const ROLE_KEYS = Object.keys(ROLES) as [RoleKey, ...RoleKey[]];

export type Access = "active" | "invited" | "new" | "off";
/** Whether someone can sign in. Read from their sign-in itself, because the saved status has been set in several ways over time. */
export function accessOf(u: { authId: string | null; inviteStatus: string | null; invitedAt: Date | string | null }): Access {
  if (u.inviteStatus === "INACTIVE") return "off";
  if (u.authId && !u.authId.startsWith("pending_")) return "active";
  return u.invitedAt ? "invited" : "new";
}

/** Who a step goes to when nobody is named. Has to agree with canActOnStep in lib/approval-matrix.ts. */
export const STEPS = {
  MANAGER: { label: "The requester's manager", note: "Any Approver, if they have no manager" },
  PROCUREMENT: { label: "Procurement", note: "Anyone in Procurement" },
  DIRECTOR: { label: "Director", note: "Anyone in Procurement, unless you name people" },
  FINANCE: { label: "Finance", note: "Any Admin, unless you name people" },
  CUSTOM: { label: "People or groups I choose", note: "" },
} as const;
export type StepKey = keyof typeof STEPS;
export const STEP_KEYS = Object.keys(STEPS) as [StepKey, ...StepKey[]];

/** The four kinds of rule about requests. */
export const RULES = {
  APPROVAL: { label: "Approval rules", add: "Add an approval rule", note: "Who approves a purchase request. Rules are checked from the top, and the first one that fits is used. Policies, budgets and account codes can add approvals on top.", empty: "", example: "Large IT purchases", says: "" },
  BLOCK: { label: "Submission blockers", add: "Add a blocker", note: "Stops a request from being submitted, and tells the requester what to do instead. Every blocker that fits counts.", empty: "No blockers yet. Any complete request can be submitted.", example: "Closed cost centre", says: "This cost centre is closed. Choose another one, or ask Finance." },
  WARN: { label: "Submission warnings", add: "Add a warning", note: "Shows the requester something to check before they submit. They can still go ahead.", empty: "No warnings yet.", example: "High-risk supplier", says: "This supplier is rated high risk. Check whether an approved one can do the same." },
  WATCH: { label: "Watcher rules", add: "Add a watcher rule", note: "Keeps people informed about a request without asking them to approve it.", empty: "Nobody is kept informed automatically yet.", example: "Tell Legal about software", says: "" },
} as const;

export const QUESTION_TYPES = { TEXT: "Short answer", TEXTAREA: "Long answer", NUMBER: "Number", DATE: "Date", DROPDOWN: "Choose from a list", CHECKBOX: "Tick box" } as const;
export type QuestionType = keyof typeof QUESTION_TYPES;

/** The lists the platform itself reads. Anything else is a list of the customer's own, for account codes and connected systems. */
export const LISTS: Record<string, { label: string; use: string }> = {
  CATEGORY: { label: "Categories", use: "What people can buy. Used on requests, suppliers, approval rules, policies and budgets." },
  DEPARTMENT: { label: "Departments", use: "Offered when you add people and write approval rules." },
  COST_CENTER: { label: "Cost centres", use: "Offered on requests and suppliers." },
  DELIVERY_ADDRESS: { label: "Delivery addresses", use: "Offered on requests." },
  UNIT_OF_MEASURE: { label: "Units", use: "Your own units, offered next to the standard ones such as each, hour and box." },
  COMMODITY: { label: "Commodity codes", use: "Up to three levels. Requests don't use these yet, but connected systems can read them." },
};
const own = (type: string) => { const s = type.replace(/_/g, " ").toLowerCase(); return s[0].toUpperCase() + s.slice(1); };
export const listLabel = (type: string) => LISTS[type]?.label ?? own(type);
export const listUse = (type: string) => LISTS[type]?.use ?? "Used where you link it to an account code, and by connected systems. Requests don't show it otherwise.";

/** Everything a connected system can be allowed to do. Only what an endpoint really checks for belongs here. */
export const SCOPES: Record<string, string> = {
  "requisitions:read": "Read requests", "requisitions:write": "Add, change and submit requests",
  "purchase_orders:read": "Read orders", "purchase_orders:write": "Send, confirm, cancel and close orders",
  "suppliers:read": "Read suppliers", "suppliers:write": "Add and change suppliers",
  "catalogs:read": "Read catalogs and their items", "catalogs:write": "Add and change catalog items",
  "lookup_values:read": "Read lists", "lookup_values:write": "Add and change list values",
  "coa:write": "Add account codes", "users:write": "Add people",
};
