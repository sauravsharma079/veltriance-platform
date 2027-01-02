import { branchesOf, branchKey } from "@/lib/approval-branches";
import { currentStage } from "@/lib/requisition-access";
import { firstOf, settingUp, type First } from "@/lib/before-approval";
import { ago, day } from "@/lib/format";
import { kindOf } from "@/lib/lines";
import { openedAt, timeKey } from "@/lib/step-times";
import { hasNoPrice } from "@/lib/order-approval";
import { partQuoted } from "@/lib/part-quotes";
import type { Asked } from "@/lib/step-people";

export type JourneyState = "done" | "now" | "next" | "stopped";
/** Who a step is with, or who did it. "auto" is Ocriwa itself. */
export type Holder = { kind: "person" | "team" | "supplier" | "auto"; name: string };
export type Lane = "requester" | "reviewers" | "purchasing" | "supplier";
export type JourneyItem = {
  key: string; state: JourneyState; title: string; detail?: string; /** Why it's with them, or what to do about it. */ note?: string; quote?: string; href?: string;
  /** Steps with the same stage happen side by side. A step without one stands alone. */
  stage?: string; holder?: Holder;
  /** Whose part of the work it is. */
  lane?: Lane;
  /** For approvals: what kind it is, when it opened and when it was decided. */
  timed?: { key: string; from?: Date | null; to?: Date | null };
};

/** How the contract for a request is going. */
export type ContractNews = { required: boolean; /** Everyone it's bought from is covered. */ done: boolean; contracts: { id: string; number: string; status: string; supplier: string | null }[] };
type Step = { id: string; stepType: string; stepLabel: string | null; sequence: number; status: string; approverMode: string; comment: string | null; decidedAt: Date | null; approver: { name: string } | null; asked?: Asked };
type Req = {
  status: string; createdAt: Date; submittedAt: Date | null; requireSourcing: boolean; sourcingEventId: string | null;
  requestor: { name: string }; approvalSteps: Step[];
  purchaseOrders: { id: string; poNumber: string; status: string; expectedDelivery: Date | null; supplier: { name: string; status?: string } | null; /** Asked about and not decided yet. */ changes?: { id: string }[]; totalAmount?: unknown }[];
  lineItems?: { itemType: string; id?: string; supplierId?: string | null }[];
  /** Whose quote was chosen, while there is no order for it yet. */
  award?: { supplier: string; onboarding: boolean } | null;
  /** How the request for quotes is going, when that's known. */
  quotes?: { status: string; asked: number; received: number; due: Date | null } | null;
  /** Who the items are to be bought from. */
  suppliers?: { id: string; name: string; status: string; portalInvitedAt: Date | null; portalSubmittedAt: Date | null; approvedAt?: Date | null }[];
  customFieldAnswers?: unknown;
  requireContract?: boolean; contract?: ContractNews | null;
};
const SIGNING: Record<string, { detail: string; holder: Holder }> = {
  DRAFT: { detail: "Being written", holder: { kind: "team", name: "Procurement" } }, NEGOTIATION: { detail: "Being agreed with the supplier", holder: { kind: "team", name: "Procurement" } },
  PENDING_APPROVAL: { detail: "Waiting for approval", holder: { kind: "team", name: "Contract approver" } }, PENDING_SIGNATURE: { detail: "Waiting for signatures", holder: { kind: "supplier", name: "Signatories" } }, ACTIVE: { detail: "Signed by everyone", holder: { kind: "team", name: "Procurement" } },
};

const isWork = (r: Req) => !!r.lineItems?.length && kindOf(r.lineItems) === "services";
export const STAGE: Record<string, string> = { MANAGER: "Manager approval", DIRECTOR: "Director approval", PROCUREMENT: "Procurement approval", FINANCE: "Finance approval", CUSTOM: "Approval" };
export const OPEN_TO: Record<string, string> = { MANAGER: "any approver", DIRECTOR: "the Procurement team", PROCUREMENT: "the Procurement team", FINANCE: "an admin", CUSTOM: "an admin" };
const listed = (n: string[], and: string) => (n.length < 2 ? n[0] : `${n.slice(0, -1).join(", ")} ${and} ${n[n.length - 1]}`);
const names = (steps: Step[]) => listed([...new Set(steps.map(s => s.asked?.who ?? s.approver?.name ?? OPEN_TO[s.stepType] ?? "an approver"))], steps[0].approverMode === "ALL" ? "and" : "or");
/** Everyone being waited for, across reviews that are open at the same time. */
const waitingFor = (steps: Step[]) => { const who = [...new Set(branchesOf(steps).map(names))]; return who.some(w => / or /.test(w)) ? who.join(", and ") : listed(who, "and"); };
const upper = (s: string) => s.replace(/^./, c => c.toUpperCase());
const holders = (steps: Step[]): Holder => ({ kind: steps.every(s => s.approver) ? "person" : "team", name: upper(names(steps)) });
const AUTO: Holder = { kind: "auto", name: "Ocriwa" }, BUYING: Holder = { kind: "team", name: "Procurement" };
function quotesNow(q: NonNullable<Req["quotes"]>): { detail: string; holder: Holder } {
  if (q.status === "DRAFT") return { detail: q.asked > 1 ? `Ready to send to ${q.asked} suppliers` : "Procurement is choosing who to ask", holder: BUYING };
  const got = `${q.received} of ${q.asked} ${q.asked === 1 ? "supplier has" : "suppliers have"} quoted`;
  if (q.status === "OPEN") return { detail: q.due ? `${got}. Due ${day(q.due)}` : got, holder: { kind: "supplier", name: `${q.asked} supplier${q.asked === 1 ? "" : "s"}` } };
  return { detail: `${got}. Procurement is choosing`, holder: BUYING };
}

/** Reviews side by side keep the same order every time the request is opened. */
const nameOf = (s: Step) => s.stepLabel || STAGE[s.stepType] || "";
/** Whoever has to act on it has it: onboarding is the supplier's until they've answered, then Procurement's. */
function laneOf(i: JourneyItem): Lane {
  if (i.key === "raised" || i.key === "cancelled") return "requester";
  if (i.timed || i.key === "approval") return "reviewers";
  if (i.key === "delivery") return "supplier";
  if (i.key === "onboard-maybe") return "supplier";
  if (i.key === "quotes" || i.key.startsWith("onboard-")) return (i.state === "now" || i.state === "stopped") && i.holder?.kind !== "supplier" ? "purchasing" : "supplier";
  return "purchasing";
}
const approvedNow = (r: Req) => r.status === "APPROVED" || r.status === "PO_CREATED";
/** What has to be settled before approval, in the order it happens. */
function settledFirst(r: Req, first: First, links: { orders: boolean; sourcing: boolean }): JourneyItem[] {
  const out: JourneyItem[] = [], waits = first.state === "waiting", off = first.calledOff || (waits && r.quotes?.status === "CANCELLED"), chosen = r.award?.supplier;
  const then = first.planned.length ? "it goes for approval" : "it's ordered";
  if (r.requireSourcing || r.sourcingEventId) {
    const going = waits && !r.award && !off ? (r.quotes ? quotesNow(r.quotes) : { detail: "Suppliers are being asked to quote", holder: BUYING }) : null;
    out.push({ key: "quotes", stage: "quotes", state: going ? "now" : "done", title: "Supplier quotes", detail: off ? "The request for quotes was cancelled, so it went on without them" : going ? going.detail : chosen ? `${chosen} was chosen` : "Supplier chosen", holder: going?.holder ?? BUYING, ...(going && partQuoted(r.customFieldAnswers) !== null && { note: "Only for the items without a supplier or a price." }), ...(links.sourcing && r.sourcingEventId && { href: `/sourcing/${r.sourcingEventId}` }) });
  }
  // Someone they named is onboarded while the others quote. Whoever won the quotes, only after that.
  const won = new Set((r.lineItems ?? []).flatMap(l => (l.supplierId && l.id && first.quoted?.includes(l.id) ? [`onboard-${l.supplierId}`] : []))), setUp = onboardingSteps(r, links);
  out.push(...setUp.filter(i => !won.has(i.key)).map(i => ({ ...i, stage: "quotes" })), ...setUp.filter(i => won.has(i.key)).map(i => ({ ...i, stage: "winner" })));
  if (waits && r.award?.onboarding && !r.suppliers?.some(s => s.name === chosen)) out.push({ key: "onboard-award", stage: "winner", state: "now", title: `Onboarding ${chosen}`, holder: BUYING, detail: `They were chosen, and have to be approved as a supplier before ${then}` });
  if (waits && r.requireSourcing && !r.award && !off) out.push({ key: "onboard-maybe", state: "next", title: "Onboarding, if they're new", holder: BUYING, detail: `Only if the supplier chosen isn't approved yet. They're asked for their details, and Procurement approves them before ${then}` });
  return out;
}
function onboardingSteps(r: Req, links: { orders: boolean }): JourneyItem[] {
  const out: JourneyItem[] = [];
  if (r.status !== "DRAFT") for (const s of r.suppliers ?? []) {
    if (s.status === "PENDING_APPROVAL") out.push({ key: `onboard-${s.id}`, stage: "supplier", state: "now", title: `Onboarding ${s.name}`, holder: s.portalInvitedAt && !s.portalSubmittedAt ? { kind: "supplier", name: s.name } : BUYING, detail: s.portalSubmittedAt ? "Procurement is reviewing their details" : s.portalInvitedAt ? "Waiting for them to fill in their details" : "Waiting for Procurement to invite them", ...(links.orders && { href: `/suppliers/${s.id}` }) });
    else if (s.status === "ACTIVE") { if (s.approvedAt && s.approvedAt > r.createdAt) out.push({ key: `onboard-${s.id}`, stage: "supplier", state: "done", title: `Onboarding ${s.name}`, holder: BUYING, detail: `Approved as a supplier, ${ago(s.approvedAt)}`, ...(links.orders && { href: `/suppliers/${s.id}` }) }); }
    else out.push({ key: `onboard-${s.id}`, stage: "supplier", state: "stopped", holder: BUYING, title: `${s.name} wasn't approved`, detail: "Procurement will need to choose another supplier", ...(links.orders && { href: `/suppliers/${s.id}` }) });
  }
  return out;
}
/** For requests that were approved before quotes and onboarding came first. */
function sourcingSteps(r: Req, links: { orders: boolean; sourcing: boolean }): JourneyItem[] {
  const out: JourneyItem[] = [], approved = approvedNow(r);
  if (r.requireSourcing || r.sourcingEventId) {
    const ordered = r.purchaseOrders.length > 0 && !partly(r), off = r.quotes?.status === "CANCELLED" && !ordered && !r.award;
    const going = approved && !ordered && !r.award && r.quotes && !off ? quotesNow(r.quotes) : null;
    out.push({ key: "quotes", stage: "supplier", state: ordered || r.award ? "done" : approved ? "now" : "next", title: "Supplier quotes", detail: off ? "The request for quotes was cancelled, so Procurement orders it another way" : ordered ? "Supplier chosen" : r.award ? `${r.award.supplier} was chosen` : going ? going.detail : approved ? "Suppliers are being asked to quote" : (partQuoted(r.customFieldAnswers) !== null ? "Only the items without a supplier or a price. The rest is ordered straight away" : "Suppliers are asked once this is approved, and Procurement picks the best offer"), holder: going?.holder ?? BUYING, ...(links.sourcing && r.sourcingEventId && { href: `/sourcing/${r.sourcingEventId}` }) });
  }
  out.push(...onboardingSteps(r, links));
  if (r.award?.onboarding && !r.suppliers?.some(s => s.name === r.award!.supplier)) out.push({ key: "onboard-award", stage: "supplier", state: "now", title: `Onboarding ${r.award.supplier}`, holder: BUYING, detail: "They were chosen, and have to be approved as a supplier before the order is raised" });
  // Whoever is chosen may be new. Saying so now explains a step that would otherwise turn up from nowhere.
  if ((r.requireSourcing || r.sourcingEventId) && !r.award && (r.purchaseOrders.length === 0 || partly(r)) && r.quotes?.status !== "CANCELLED") out.push({ key: "onboard-maybe", state: "next", title: "Onboarding, if they're new", holder: BUYING, detail: "Only if the supplier chosen isn't approved yet. They're asked for their details, and Procurement approves them" });
  return out;
}

/** The whole life of a request in order: who has decided, whose turn it is, and what's still to come. */
export const journey = (r: Req, links: { orders: boolean; sourcing: boolean }): JourneyItem[] => steps(r, links).map(i => ({ ...i, lane: laneOf(i) }));
function steps(r: Req, links: { orders: boolean; sourcing: boolean }): JourneyItem[] {
  const out: JourneyItem[] = [{ key: "raised", state: r.submittedAt || r.status !== "DRAFT" ? "done" : "now", title: r.status === "DRAFT" ? "Draft" : "Submitted", detail: `${r.requestor.name}, ${ago(r.submittedAt ?? r.createdAt)}`, holder: { kind: "person", name: r.requestor.name } }];
  const stopped = r.status === "REJECTED" || r.status === "CANCELLED";
  const now = currentStage(r.approvalSteps);

  // Quotes and the supplier come before anyone is asked to approve it.
  const first = firstOf(r.customFieldAnswers), waits = settingUp(r);
  if (first && !(stopped && first.state === "waiting")) out.push(...settledFirst(r, first, links));
  if (waits) for (const [n, p] of first!.planned.entries()) out.push({ key: `planned${n}`, stage: `s${p.seq}`, timed: { key: p.kind }, state: "next", title: p.title, detail: upper(p.who), holder: { kind: "team", name: upper(p.who) } });

  if (r.status === "DRAFT") for (const s of r.suppliers ?? []) if (s.status === "PENDING_APPROVAL") out.push({ key: `onboard-${s.id}`, stage: "supplier", state: "next", title: `Onboarding ${s.name}`, holder: BUYING, detail: "They're approved as a supplier first, and then it goes to your approvers", ...(links.orders && { href: `/suppliers/${s.id}` }) });
  // Who exactly is worked out when it's submitted, from the rules of that day.
  if (r.status === "DRAFT") out.push({ key: "approval", state: "next", title: "Approval", detail: "Your workspace's rules decide who approves it, once it's submitted" });
  const reviews = branchesOf([...r.approvalSteps].sort((x, y) => x.sequence - y.sequence || nameOf(x).localeCompare(nameOf(y)))), refused = r.approvalSteps.find(s => s.status === "REJECTED");
  for (const group of reviews) {
    const seq = group[0].sequence, beside = reviews.filter(g => g[0].sequence === seq).length > 1, key = beside ? branchKey(group[0]) : `s${seq}`, stage = `s${seq}`;
    if (refused && seq > refused.sequence) break;
    const title = group[0].stepLabel || STAGE[group[0].stepType] || "Approval", kind = timeKey(group[0]), from = openedAt(r, seq);
    const no = group.find(s => s.status === "REJECTED"), yes = group.filter(s => s.status === "APPROVED"), waiting = group.filter(s => s.status === "PENDING");
    if (no) { out.push({ key, stage, timed: { key: kind, from, to: no.decidedAt }, state: "stopped", title, detail: `Not approved by ${no.approver?.name ?? "the approver"}${no.decidedAt ? `, ${ago(no.decidedAt)}` : ""}`, quote: no.comment ?? undefined, ...(no.approver && { holder: { kind: "person", name: no.approver.name } }) }); continue; }
    if (waiting.length === 0 && yes.length === 0) continue; // skipped
    if (waiting.length === 0) { const last = yes[yes.length - 1], by = yes.map(s => ({ ...s, approverMode: "ALL" })); out.push({ key, stage, timed: { key: kind, from, to: last.decidedAt }, state: "done", title, detail: `Approved by ${names(by)}${last.decidedAt ? `, ${ago(last.decidedAt)}` : ""}`, quote: yes.map(s => s.comment).filter(Boolean).join(" ") || undefined, holder: holders(by) }); continue; }
    const isNow = now[0]?.sequence === seq && !stopped, why = [...new Set(waiting.flatMap(s => (s.asked?.note ? [s.asked.note] : [])))].join(" ");
    out.push({ key, stage, timed: { key: kind, from: isNow ? from : null }, state: isNow ? "now" : "next", title, detail: `${isNow ? `Waiting for ${names(waiting)}` : upper(names(waiting))}${yes.length ? ` (${yes.length} already approved)` : ""}`, holder: holders(waiting), ...(why && { note: why }) });
  }
  if (stopped) { if (r.status === "CANCELLED") out.push({ key: "cancelled", state: "stopped", title: "Cancelled" }); return out; }

  const approved = approvedNow(r);
  if (!first) out.push(...sourcingSteps(r, links));
  if (r.requireContract || r.contract) {
    const c = r.contract, open = c?.contracts.find(x => x.status !== "ACTIVE") ?? c?.contracts[0], at = open && SIGNING[open.status], from = [...new Set(c?.contracts.map(x => x.supplier).filter(Boolean))].join(", ");
    const state: JourneyState = c?.done ? "done" : approved && (open || r.purchaseOrders.length > 0) ? "now" : "next";
    out.push({ key: "contract", state, title: from ? `Contract with ${from}` : "Contract", holder: state === "now" ? at?.holder ?? BUYING : BUYING, detail: state === "done" ? (open ? `${open.number}, signed by everyone` : "Covered by a contract that's already signed") : open && at ? `${open.number}. ${at.detail}` : "Signed before anything is ordered", ...(links.orders && open && { href: `/contracts/${open.id}` }) });
  }
  if (r.purchaseOrders.length === 0) {
    const quoting = !first && !r.award && (r.requireSourcing || !!r.sourcingEventId);
    out.push({ key: "order", state: approved && !quoting ? "now" : "next", title: "Order", detail: approved && !quoting ? (!r.award ? "Being raised" : r.award.onboarding ? `Raised once ${r.award.supplier} is approved as a supplier` : "Not raised yet") : undefined, holder: AUTO }, { key: "delivery", state: "next", title: isWork(r) ? "The work" : "Delivery" });
    return out;
  }
  for (const p of r.purchaseOrders) out.push({
    key: p.id, stage: "order", holder: p.status !== "DRAFT" && p.supplier ? { kind: "supplier", name: p.supplier.name } : approved ? BUYING : AUTO, state: p.status === "DRAFT" ? (approved && !unsigned(r) ? "now" : "next") : p.status === "CANCELLED" ? "stopped" : "done",
    title: `Order ${p.poNumber}`, ...(links.orders && { href: `/purchase-orders/${p.id}` }),
    detail: p.status === "DRAFT" ? (!approved ? `Goes to ${p.supplier?.name ?? "the supplier"} once this is approved` : p.changes?.length ? "Costs more than was approved, so someone is deciding whether to agree" : !p.supplier ? "Procurement is choosing a supplier" : hasNoPrice(p) ? `Procurement is confirming the price with ${p.supplier.name}` : p.supplier.status === "PENDING_APPROVAL" ? `Goes to ${p.supplier.name} once they're approved` : unsigned(r) ? `Goes to ${p.supplier.name} once the contract is signed` : `Ready to send to ${p.supplier.name}`) : p.status === "CANCELLED" ? "Cancelled" : `Sent to ${p.supplier?.name ?? "the supplier"}${p.status === "SENT" ? "" : ", and confirmed"}`,
  });
  const live = r.purchaseOrders.filter(p => p.status !== "CANCELLED"), rest = partly(r);
  if (rest) out.push({ key: "order", stage: "order", state: "next", title: "Order for the rest", detail: r.award ? `Goes to ${r.award.supplier}${r.award.onboarding ? " once they're approved as a supplier" : ""}` : "Raised once a quote is chosen", holder: AUTO });
  if (live.length === 0) return out;
  const arrived = live.filter(p => p.status === "RECEIVED" || p.status === "CLOSED").length;
  const due = live.filter(p => !["RECEIVED", "CLOSED"].includes(p.status)).map(p => p.expectedDelivery).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
  const some = arrived > 0 || live.some(p => p.status === "PARTIALLY_RECEIVED");
  out.push({ key: "delivery", state: arrived === live.length && !rest ? "done" : live.every(p => p.status === "DRAFT") ? "next" : "now", title: isWork(r) ? "The work" : "Delivery", holder: live.length === 1 && live[0].supplier ? { kind: "supplier", name: live[0].supplier.name } : { kind: "team", name: r.requestor.name }, detail: arrived === live.length && !rest ? (isWork(r) ? "Done" : "Everything has arrived") : [some ? (isWork(r) ? "Partly done" : "Partly delivered") : "", due ? `Due ${day(due)}` : ""].filter(Boolean).join(". ") || undefined });
  return out;
}

/** Some items are ordered already, and the rest is still out for quotes. */
const partly = (r: Req) => r.status === "APPROVED" && r.purchaseOrders.length > 0 && (firstOf(r.customFieldAnswers) ? !!r.award : partQuoted(r.customFieldAnswers) !== null);
const unsigned = (r: Req) => !!r.contract?.required && !r.contract.done;
/** The one line at the top that says where the request is. */
export function headline(r: Req): string {
  const now = currentStage(r.approvalSteps);
  switch (r.status) {
    case "DRAFT": return "Not submitted yet";
    case "REJECTED": { const by = r.approvalSteps.find(s => s.status === "REJECTED")?.approver?.name; return by ? `${by} didn't approve this` : "This request was turned down"; }
    case "CANCELLED": return "Nothing will be ordered";
  }
  const first = firstOf(r.customFieldAnswers);
  if (settingUp(r)) {
    const then = first!.planned.length ? "Then it goes for approval" : "Then it's ordered", names = (r.suppliers ?? []).filter(s => s.status === "PENDING_APPROVAL").map(s => s.name);
    if (r.requireSourcing && !r.award) return `${!r.quotes ? "Getting quotes from suppliers" : r.quotes.status === "DRAFT" ? "Suppliers are being asked to quote" : r.quotes.status === "OPEN" ? "Waiting for suppliers to quote" : "Procurement is choosing a quote"}. ${then}`;
    if (r.award?.onboarding && !names.includes(r.award.supplier)) names.unshift(r.award.supplier);
    return names.length ? `Waiting for ${listed(names, "and")} to be approved as ${names.length === 1 ? "a supplier" : "suppliers"}. ${then}` : first!.planned.length ? "On its way to its approvers" : "Being ordered";
  }
  if (now.length && r.status !== "APPROVED" && r.status !== "PO_CREATED") return `Waiting for ${waitingFor(now)} to approve`;
  if (r.purchaseOrders.length === 0 && r.award) return `Approved. ${r.award.supplier} was chosen, and the order ${r.award.onboarding ? "is raised once they're approved as a supplier" : "hasn't been raised yet"}`;
  if (!first && r.quotes?.status === "CANCELLED" && !r.award && (r.purchaseOrders.length === 0 || partly(r))) return "Approved. The request for quotes was cancelled, so Procurement orders it another way";
  if (partly(r)) return r.award ? `Partly ordered. ${r.award.supplier} was chosen for the rest, and ${r.award.onboarding ? "the order is raised once they're approved as a supplier" : "the order hasn't been raised yet"}` : "Partly ordered. Suppliers are being asked to quote on the rest";
  if (r.purchaseOrders.length === 0) return !first && (r.requireSourcing || r.sourcingEventId) ? "Approved. Suppliers are being asked to quote" : "Approved. The order is being raised";
  const live = r.purchaseOrders.filter(p => p.status !== "CANCELLED");
  if (live.length === 0) return "The order was cancelled";
  if (live.every(p => p.status === "RECEIVED" || p.status === "CLOSED")) return isWork(r) ? "Done" : "Delivered";
  const held = live.find(p => p.status === "DRAFT" && p.supplier?.status === "PENDING_APPROVAL");
  if (held && live.every(p => p.status === "DRAFT")) return `Approved. The order goes out once ${held.supplier!.name} is approved as a supplier`;
  if (live.every(p => p.status === "DRAFT") && live.some(p => p.changes?.length)) return "Approved, but the order costs more, so someone has to agree to that";
  if (live.every(p => p.status === "DRAFT") && unsigned(r)) return "Approved. The order goes out once the contract is signed";
  return live.every(p => p.status === "DRAFT") ? "Approved. The order hasn't been sent yet" : isWork(r) ? "Ordered, and the work isn't finished yet" : "Ordered, awaiting delivery";
}
