import { ROLES, type RoleKey } from "@/lib/settings-words";

// Turns the audit trail into sentences. No database, so the browser can use it too.

export type LogRow = {
  id: string; event: string; createdAt: string | Date;
  request: { userName?: string; entity?: string; entityId?: string; entityLabel?: string; action?: string; details?: Record<string, unknown> };
};
export const KINDS: Record<string, string> = {
  REQUISITION: "Requests", PURCHASE_ORDER: "Orders", SUPPLIER: "Suppliers", CONTRACT: "Contracts", CONTRACT_CLAUSE: "Contract clauses", SOURCING: "Sourcing", INVOICE: "Invoices", GOODS_RECEIPT: "Receipts",
  AGENT: "Agents", USER: "People", APPROVAL_RULE: "Approval rules", APPROVAL_GROUP: "Approval groups", POLICY: "Policies", BUDGET: "Budgets", CUSTOM_FIELD: "Questions", LOOKUP: "Lists", COA: "Chart of accounts", CATALOG: "Catalogs", INTEGRATION: "Connections", API_CLIENT: "API access", WORKSPACE: "Workspace", LICENSE: "Licence",
};
export const ACTIONS: Record<string, string> = { CREATED: "Added", UPDATED: "Changed", DELETED: "Deleted", SUBMITTED: "Submitted", APPROVED: "Approved", REJECTED: "Turned down", SENT: "Sent", CANCELLED: "Cancelled", UPLOADED: "Uploaded" };
const STEP: Record<string, string> = { MANAGER: "manager", DIRECTOR: "director", PROCUREMENT: "procurement", FINANCE: "finance" };
const UPLOADS: Record<string, [string, string]> = { USER: ["person", "people"], LOOKUP: ["list value", "list values"], COA: ["account code", "account codes"], CATALOG: ["catalog item", "catalog items"], REQUISITION: ["request", "requests"] };

/** Steps in getting quotes and agreeing a contract that "updated" would hide. */
function moved(entity: string, d: Record<string, unknown>): string | null {
  if (entity === "SOURCING") {
    if (d.bid) return d.bid === "revised" ? "changed their quote" : "sent a quote";
    if (d.declined) return "won't be quoting";
    return ({ publish: "sent it to suppliers", close: "stopped taking quotes", award: "chose a supplier", cancel: "cancelled it" } as Record<string, string>)[d.transition as string] ?? null;
  }
  if (d.counterProposal) return `suggested changes, saved as version ${d.counterProposal}`;
  if (d.version && d.signed === undefined) return `saved version ${d.version}`;
  if (d.signed) return d.published ? "signed it, and it's now in force" : "signed it";
  if (d.declined) return "declined to sign it";
  if (d.transition === "approve" && d.selfApproved) return null; // said in full below
  return ({ share: "shared it with the supplier", submit: "asked for approval", return: "sent it back to draft", approve: "approved it for signature", withdraw: "took it back from signature", cancel: "cancelled it", terminate: "terminated it" } as Record<string, string>)[d.transition as string] ?? null;
}

/** A step in assessing a supplier's risk. */
function assessed(d: Record<string, unknown>, what: string): string | null {
  if (!d.assessment) return null;
  if (d.exposure) return `set the exposure of${what} to ${String(d.exposure).toLowerCase()}`;
  if (d.sent) return ({ questions: `sent risk questions to${what}`, back: `asked${what} to look at their answers again`, reminder: `reminded${what} about the risk questions` } as Record<string, string>)[d.sent as string] ?? null;
  if (d.decision) return `${{ ACCEPTED: "accepted", CONDITIONS: "accepted, with conditions,", DECLINED: "didn't accept" }[d.decision as string] ?? "decided on"} the risk of${what}${d.problems ? `, with ${d.problems} problem${d.problems === 1 ? "" : "s"} to fix` : ""}`;
  return d.answered ? `answered the risk questions for${what}` : d.recalled ? `took back the risk questions for${what}` : d.cancelled ? `ended the risk assessment of${what}` : null;
}

/** One line of the trail, as a sentence. */
export function describe(row: LogRow): string {
  const req = row.request || {};
  const action = req.action || row.event?.split(".")?.[1] || "";
  const entity = req.entity || row.event?.split(".")?.[0] || "";
  const who = req.userName ?? "Someone";
  const what = req.entityLabel ? ` "${req.entityLabel}"` : "";
  const to = entity === "SUPPLIER" ? (req.details?.to as string | undefined) : undefined;
  if (to) return `${who} ${({ ACTIVE: "approved", BLOCKED: "blocked", INACTIVE: action === "REJECTED" ? "turned down" : "stopped using", PENDING_APPROVAL: "sent back to review" } as Record<string, string>)[to] ?? "updated"}${what}`;
  if (action === "UPLOADED" && entity === "SUPPLIER" && req.details?.portal) return `${who} sent a document`;
  if (action === "UPLOADED") { const d = req.details ?? {}, n = Number(d.created ?? 0) + Number(d.updated ?? 0); if (d.created !== undefined && entity in UPLOADS) return `${who} uploaded ${n} ${n === 1 ? UPLOADS[entity][0] : UPLOADS[entity][1]}`; }
  if (entity === "USER" && action === "UPDATED" && (req.details?.access as { to?: string } | undefined)?.to) return `${who} ${(req.details!.access as { to: string }).to === "off" ? "switched off access for" : "gave access back to"}${what}`;
  if (action === "UPLOADED" && entity === "INVOICE") return `${who} ${req.details?.replaced ? "replaced" : "attached"} the original`;
  if (entity === "USER" && action === "SENT") return `${who} invited${what}`;
  if (entity === "WORKSPACE" && action === "VIEWED") return `${who} downloaded ${req.entityLabel}`;
  const risk = entity === "SUPPLIER" ? assessed(req.details ?? {}, what) : null;
  if (risk) return `${who} ${risk}`;
  const site = entity === "SUPPLIER" && req.details?.siteDone ? `"${req.details.site}"` : null;
  if (site) return `${who} ${({ added: `added the site ${site} to`, changed: `changed the site ${site} of`, stopped: `stopped ordering from the site ${site} of`, restarted: `started ordering again from the site ${site} of`, removed: `removed the site ${site} from`, "bank entered": `entered a bank account (${req.details!.account}) for the site ${site} of`, "bank approved": `approved the bank account (${req.details!.account}) for the site ${site} of`, "bank refused": `refused the bank account (${req.details!.account}) for the site ${site} of`, "bank withdrawn": `took back the bank account they entered for the site ${site} of`, "bank seen": `opened the bank details for the site ${site} of` } as Record<string, string>)[req.details!.siteDone as string] ?? `updated the site ${site} of`}${what}`;
  const said = entity === "SOURCING" || entity === "CONTRACT" ? moved(entity, req.details ?? {}) : null;
  if (said) return `${who} ${said}${req.entityLabel ? `: ${req.entityLabel}` : ""}`;
  switch (action) {
    case "AI_READ": return `${who} had AI read an invoice for${what}`;
    case "CREATED": return `${who} created${what}`;
    case "UPDATED": {
      if (req.details?.toApprovers) return `${who} sent${what} to its approvers${req.details.supplier ? `, with ${req.details.supplier} as the supplier` : ""}`;
      if (req.details?.supplierRefused) return `${who} gave${what} back, because ${req.details.supplierRefused} wasn't approved as a supplier`;
      if (req.details?.takenBack) return `${who} took back${what} before it was decided`;
      if (req.details?.contractNeeded !== undefined) return `${who} ${req.details.contractNeeded ? "asked for a signed contract on" : "let"}${what}${req.details.contractNeeded ? "" : " go ahead without a contract"}${req.details.reason ? `: "${req.details.reason}"` : ""}`;
      if (req.details?.fileAdded) return `${who} added the file "${req.details.fileAdded}" to${what}`;
      if (req.details?.orderedFrom) return `${who} moved${what} to the supplier's site "${req.details.orderedFrom}"`;
      if (req.details?.fileRemoved) return `${who} removed the file "${req.details.fileRemoved}" from${what}`;
      const code = req.details?.accountCode as { from?: string; to?: string } | undefined;
      if (code?.to) return `${who} changed the account code of${req.details?.item ? ` "${req.details.item}" on` : ""}${what} to ${code.to}${req.details?.changedOn ? `, by changing it on ${req.details.changedOn}` : ""}`;
      const fields = (req.details?.fields as string[] | undefined) ?? (req.details?.changeOrder ? ["change order"] : undefined);
      return `${who} updated${what}${fields?.length ? ` (${fields.join(", ")})` : ""}`;
    }
    case "DELETED": return `${who} deleted${what}`;
    case "SENT": {
      const method = req.details?.method as string | undefined;
      return `${who} sent${what}${method ? ` via ${method}` : ""}${req.details?.isChangeOrder ? ` (change order #${req.details?.changeOrderNumber})` : ""}`;
    }
    case "APPROVED": return `${who} approved${what}${req.details?.selfApproved ? " themselves, because nobody else could" : ""}${req.details?.review ? ` at the "${req.details.review}" step` : STEP[req.details?.step as string] ? ` at the ${STEP[req.details?.step as string]} step` : ""}${req.details?.bankDetailsEnteredBy ? `, including the bank details ${req.details.bankDetailsEnteredBy} entered` : ""}${req.details?.contactEmailChangedBy ? `${req.details?.bankDetailsEnteredBy ? " and" : ", including"} the contact email ${req.details.contactEmailChangedBy} changed` : ""}`;
    case "REJECTED": return `${who} rejected${what}`;
    case "UPLOADED": return `${who} bulk-uploaded ${req.details?.total ?? ""} row(s) to ${entity.toLowerCase()}`;
    case "SUBMITTED": return `${who} submitted${what}`;
    case "CANCELLED": return `${who} ${req.details?.voided ? "voided" : "cancelled"}${what}${req.details?.voided && req.details.reason ? `: "${req.details.reason}"` : ""}`;
    case "VIEWED": if (req.details?.bankDetails) return `${who} opened the bank details to pay${what}`;
      return `${who} opened ${req.entityLabel ?? "a record"}`;
    default: return `${who} ${action.toLowerCase()}${what}`;
  }
}


const NAMES: Record<string, string> = { warnPct: "warning percentage", hardStop: "refuse requests over budget", startDate: "first day", endDate: "last day", active: "switched on", required: "has to be filled in", people: "how many people", companyCode: "company code",  managerId: "manager", costCenter: "cost centre", groupName: "supplier group", employeeId: "employee ID", approvalReminderHours: "days before a reminder", approvalEscalationHours: "days before telling someone else" };
const say = (v: unknown): string => (v === null || v === undefined || v === "" ? "nothing" : v === true ? "yes" : v === false ? "no" : typeof v === "object" ? "" : ROLES[v as RoleKey]?.label ?? String(v));
/** What changed, from what to what, where that was recorded. People are kept by id there, so for a manager only the fact is given. */
export function changes(row: { request: unknown }): string[] {
  const details = (row.request as LogRow["request"] | null)?.details ?? {};
  return Object.entries(details).flatMap(([k, v]) => {
    if (k === "partAdded" || k === "codeAdded") return [`added the ${k === "partAdded" ? "part" : "code"} ${v}`];
    if (k === "partRemoved" || k === "codeRemoved") return [`removed the ${k === "partRemoved" ? "part" : "code"} ${v}`];
    if (k === "codeChanged") return [`changed the code ${v}`];
    if (k === "reviewersChanged") return ["who reviews it changed"];
    if (k === "secretReplaced") return ["secret replaced"];
    if (k === "access" || !v || typeof v !== "object" || !("from" in v) || !("to" in v)) return [];
    const name = NAMES[k] ?? k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    return [k === "managerId" ? "manager changed" : k.endsWith("Hours") ? `${name}: ${Number(v.from) / 24} to ${Number(v.to) / 24}` : `${name}: ${say(v.from)} to ${say(v.to)}`];
  });
}
