import { currentStage } from "@/lib/requisition-access";
import { ago, day } from "@/lib/format";
import { kindOf } from "@/lib/lines";
import { hasNoPrice } from "@/lib/order-approval";

export type JourneyState = "done" | "now" | "next" | "stopped";
export type JourneyItem = { key: string; state: JourneyState; title: string; detail?: string; quote?: string; href?: string };

type Step = { id: string; stepType: string; stepLabel: string | null; sequence: number; status: string; approverMode: string; comment: string | null; decidedAt: Date | null; approver: { name: string } | null };
type Req = {
  status: string; createdAt: Date; submittedAt: Date | null; requireSourcing: boolean; sourcingEventId: string | null;
  requestor: { name: string }; approvalSteps: Step[];
  purchaseOrders: { id: string; poNumber: string; status: string; expectedDelivery: Date | null; supplier: { name: string; status?: string } | null; /** Asked about and not decided yet. */ changes?: { id: string }[]; totalAmount?: unknown }[];
  lineItems?: { itemType: string }[];
  /** Whose quote was chosen, while there is no order for it yet. */
  award?: { supplier: string; onboarding: boolean } | null;
  /** Who the items are to be bought from. */
  suppliers?: { id: string; name: string; status: string; portalInvitedAt: Date | null; portalSubmittedAt: Date | null }[];
};

const isWork = (r: Req) => !!r.lineItems?.length && kindOf(r.lineItems) === "services";
export const STAGE: Record<string, string> = { MANAGER: "Manager approval", DIRECTOR: "Director approval", PROCUREMENT: "Procurement approval", FINANCE: "Finance approval", CUSTOM: "Approval" };
export const OPEN_TO: Record<string, string> = { MANAGER: "any approver", DIRECTOR: "the Procurement team", PROCUREMENT: "the Procurement team", FINANCE: "an admin", CUSTOM: "an admin" };
const names = (steps: Step[]) => {
  const n = [...new Set(steps.map(s => s.approver?.name ?? OPEN_TO[s.stepType] ?? "an approver"))];
  return n.length < 2 ? n[0] : `${n.slice(0, -1).join(", ")} ${steps[0].approverMode === "ALL" ? "and" : "or"} ${n[n.length - 1]}`;
};

/** The whole life of a request in order: who has decided, whose turn it is, and what's still to come. */
export function journey(r: Req, links: { orders: boolean; sourcing: boolean }): JourneyItem[] {
  const out: JourneyItem[] = [{ key: "raised", state: r.submittedAt || r.status !== "DRAFT" ? "done" : "now", title: r.status === "DRAFT" ? "Draft" : "Submitted", detail: `${r.requestor.name}, ${ago(r.submittedAt ?? r.createdAt)}` }];
  const stopped = r.status === "REJECTED" || r.status === "CANCELLED";
  const now = currentStage(r.approvalSteps);

  for (const seq of [...new Set(r.approvalSteps.map(s => s.sequence))].sort((a, b) => a - b)) {
    const group = r.approvalSteps.filter(s => s.sequence === seq);
    const title = group[0].stepLabel || STAGE[group[0].stepType] || "Approval";
    const no = group.find(s => s.status === "REJECTED"), yes = group.filter(s => s.status === "APPROVED"), waiting = group.filter(s => s.status === "PENDING");
    if (no) { out.push({ key: `s${seq}`, state: "stopped", title, detail: `Not approved by ${no.approver?.name ?? "the approver"}${no.decidedAt ? `, ${ago(no.decidedAt)}` : ""}`, quote: no.comment ?? undefined }); break; }
    if (waiting.length === 0 && yes.length === 0) continue; // skipped
    if (waiting.length === 0) { const last = yes[yes.length - 1]; out.push({ key: `s${seq}`, state: "done", title, detail: `Approved by ${names(yes.map(s => ({ ...s, approverMode: "ALL" })))}${last.decidedAt ? `, ${ago(last.decidedAt)}` : ""}`, quote: yes.map(s => s.comment).filter(Boolean).join(" ") || undefined }); continue; }
    const isNow = now[0]?.sequence === seq && !stopped;
    out.push({ key: `s${seq}`, state: isNow ? "now" : "next", title, detail: `${isNow ? `Waiting for ${names(waiting)}` : names(waiting).replace(/^./, c => c.toUpperCase())}${yes.length ? ` (${yes.length} already approved)` : ""}` });
  }
  if (stopped) { if (r.status === "CANCELLED") out.push({ key: "cancelled", state: "stopped", title: "Cancelled" }); return out; }

  const approved = r.status === "APPROVED" || r.status === "PO_CREATED";
  if (r.requireSourcing || r.sourcingEventId) {
    const ordered = r.purchaseOrders.length > 0;
    out.push({ key: "quotes", state: ordered || r.award ? "done" : approved ? "now" : "next", title: "Supplier quotes", detail: ordered ? "Supplier chosen" : r.award ? `${r.award.supplier} was chosen` : approved ? "Suppliers are being asked to quote" : "This will go out for quotes once approved", ...(links.sourcing && r.sourcingEventId && { href: `/dashboard/sourcing/${r.sourcingEventId}` }) });
  }
  // A supplier who's new is onboarded alongside the approval, so it can already be under way.
  if (r.status !== "DRAFT") for (const s of r.suppliers ?? []) {
    if (s.status === "PENDING_APPROVAL") out.push({ key: `onboard-${s.id}`, state: "now", title: `Onboarding ${s.name}`, detail: s.portalSubmittedAt ? "Procurement is reviewing their details" : s.portalInvitedAt ? "Waiting for them to fill in their details" : "Waiting for Procurement to invite them", ...(links.orders && { href: `/dashboard/suppliers/${s.id}` }) });
    else if (s.status !== "ACTIVE") out.push({ key: `onboard-${s.id}`, state: "stopped", title: `${s.name} wasn't approved`, detail: "Procurement will need to choose another supplier", ...(links.orders && { href: `/dashboard/suppliers/${s.id}` }) });
  }
  if (r.purchaseOrders.length === 0) {
    const quoting = !r.award && (r.requireSourcing || !!r.sourcingEventId);
    out.push({ key: "order", state: approved && !quoting ? "now" : "next", title: "Order", detail: approved && !quoting ? (!r.award ? "Being raised" : r.award.onboarding ? `Raised once ${r.award.supplier} is approved as a supplier` : "Not raised yet") : undefined }, { key: "delivery", state: "next", title: isWork(r) ? "The work" : "Delivery" });
    return out;
  }
  for (const p of r.purchaseOrders) out.push({
    key: p.id, state: p.status === "DRAFT" ? (approved ? "now" : "next") : p.status === "CANCELLED" ? "stopped" : "done",
    title: `Order ${p.poNumber}`, ...(links.orders && { href: `/dashboard/purchase-orders/${p.id}` }),
    detail: p.status === "DRAFT" ? (!approved ? `Goes to ${p.supplier?.name ?? "the supplier"} once this is approved` : p.changes?.length ? "Costs more than was approved, so someone is deciding whether to agree" : !p.supplier ? "Procurement is choosing a supplier" : hasNoPrice(p) ? `Procurement is confirming the price with ${p.supplier.name}` : p.supplier.status === "PENDING_APPROVAL" ? `Goes to ${p.supplier.name} once they're approved` : `Ready to send to ${p.supplier.name}`) : p.status === "CANCELLED" ? "Cancelled" : `Sent to ${p.supplier?.name ?? "the supplier"}${p.status === "SENT" ? "" : ", and confirmed"}`,
  });
  const live = r.purchaseOrders.filter(p => p.status !== "CANCELLED");
  if (live.length === 0) return out;
  const arrived = live.filter(p => p.status === "RECEIVED" || p.status === "CLOSED").length;
  const due = live.filter(p => !["RECEIVED", "CLOSED"].includes(p.status)).map(p => p.expectedDelivery).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
  const some = arrived > 0 || live.some(p => p.status === "PARTIALLY_RECEIVED");
  out.push({ key: "delivery", state: arrived === live.length ? "done" : live.every(p => p.status === "DRAFT") ? "next" : "now", title: isWork(r) ? "The work" : "Delivery", detail: arrived === live.length ? (isWork(r) ? "Done" : "Everything has arrived") : [some ? (isWork(r) ? "Partly done" : "Partly delivered") : "", due ? `Due ${day(due)}` : ""].filter(Boolean).join(". ") || undefined });
  return out;
}

/** The one line at the top that says where the request is. */
export function headline(r: Req): string {
  const now = currentStage(r.approvalSteps);
  switch (r.status) {
    case "DRAFT": return "Not submitted yet";
    case "REJECTED": { const by = r.approvalSteps.find(s => s.status === "REJECTED")?.approver?.name; return by ? `${by} didn't approve this` : "This request was turned down"; }
    case "CANCELLED": return "Nothing will be ordered";
  }
  if (now.length && r.status !== "APPROVED" && r.status !== "PO_CREATED") return `Waiting for ${names(now)} to approve`;
  if (r.purchaseOrders.length === 0 && r.award) return `Approved. ${r.award.supplier} was chosen, and the order ${r.award.onboarding ? "is raised once they're approved as a supplier" : "hasn't been raised yet"}`;
  if (r.purchaseOrders.length === 0) return r.requireSourcing || r.sourcingEventId ? "Approved. Suppliers are being asked to quote" : "Approved. The order is being raised";
  const live = r.purchaseOrders.filter(p => p.status !== "CANCELLED");
  if (live.length === 0) return "The order was cancelled";
  if (live.every(p => p.status === "RECEIVED" || p.status === "CLOSED")) return isWork(r) ? "Done" : "Delivered";
  const held = live.find(p => p.status === "DRAFT" && p.supplier?.status === "PENDING_APPROVAL");
  if (held && live.every(p => p.status === "DRAFT")) return `Approved. The order goes out once ${held.supplier!.name} is approved as a supplier`;
  if (live.every(p => p.status === "DRAFT") && live.some(p => p.changes?.length)) return "Approved, but the order costs more, so someone has to agree to that";
  return live.every(p => p.status === "DRAFT") ? "Approved. The order hasn't been sent yet" : isWork(r) ? "Ordered, and the work isn't finished yet" : "Ordered, awaiting delivery";
}
