import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { access, isBuyer } from "@/lib/assistant/areas";
import { has, list, lower, some, upper, type Ctx } from "@/lib/assistant/context";
import type { Found, Item, RecordKind } from "@/lib/assistant/types";
import { activeDelegators } from "@/lib/approval-delegation";
import { approverMayView } from "@/lib/contract-approval";
import { beforeApproval, CONTRACT_STATUS, contractHeadline, contractJourney, contractType, ending } from "@/lib/contract-rules";
import { age, day, money } from "@/lib/format";
import type { MatchResult } from "@/lib/invoice-match";
import { daysOverdue, INVOICE_STATUS, invoiceHeadline, invoiceJourney } from "@/lib/invoice-rules";
import { howMuch, isService, LINE_ORDER } from "@/lib/lines";
import { checklistFor } from "@/lib/onboarding";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { daysLate, orderHeadline, orderJourney } from "@/lib/order-journey";
import { LIVE_ORDER, ORDER_STATUS } from "@/lib/order-status";
import { canEditSupplier, orderScopeFor } from "@/lib/permissions";
import { mayReceive } from "@/lib/receiving";
import { boughtAs, ORDERED, priceNow } from "@/lib/request-amount";
import { contractBlocker, contractNews } from "@/lib/request-contract";
import { awardsFor } from "@/lib/request-awards";
import { canDecide, canSeeRequisition } from "@/lib/requisition-access";
import { headline, journey, type JourneyItem } from "@/lib/requisition-journey";
import { askedAt, settingUp, withApprovers } from "@/lib/before-approval";
import { REQUISITION_STATUS } from "@/lib/requisition-status";
import { suppliersOn } from "@/lib/decision-facts";
import { EVENT_TYPE_OPTIONS, SOURCING_STATUS, requestStage, sourcingHeadline, sourcingJourney } from "@/lib/sourcing-rules";
import { peopleHere, withAsked } from "@/lib/step-people";
import { supplierHeadline, supplierJourney } from "@/lib/supplier-journey";
import { payBook } from "@/lib/payee";
import { holdText } from "@/lib/site-bank";
import { placeText, withSite } from "@/lib/supplier-sites";
import type { RiskBreakdown } from "@/lib/supplier-risk";
import { OPEN } from "@/lib/tprm/assess";
import { EXPOSURE_WORDS } from "@/lib/tprm/exposure";
import { standing } from "@/lib/tprm/standing";
import { ownChange, RISK_WORDS, SUPPLIER_STATUS, supplierRights } from "@/lib/supplier-rules";

// One record, described in full. Each of these checks access itself, the same way the record's own page does, and answers
// null when this person couldn't open it. A caller never says whether that's because it's missing or because it's closed to them.

const steps = (j: JourneyItem[]) => j.map(({ state, title, detail }) => ({ state, title, detail }));
const facts = (f: [string, string | null | undefined | false][]) => f.filter((x): x is [string, string] => !!x[1]);
/** "2 hours", or "Quantity 2" when there's no unit to say it for us. */
const quantity = (l: Parameters<typeof howMuch>[0]) => { const q = howMuch(l); return /^[\d.,]+$/.test(q) ? `Quantity ${q}` : q; };
/** A headline isn't always a sentence; this makes it one. */
const say = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/** Requests this person may open. Narrower than the rule in canSeeRequisition where the database can't tell, so check that too. */
export async function requestScope(c: Ctx): Promise<Prisma.RequisitionWhereInput> {
  if (c.buyer) return { organizationId: c.org.id };
  const me = [c.me.id, ...await activeDelegators(c.me.id)];
  return { organizationId: c.org.id, OR: [{ requestorId: c.me.id }, { watchers: { some: { userId: c.me.id } } }, { approvalSteps: { some: { approverId: { in: me } } } }, ...(c.me.role === "APPROVER" ? [{ approvalSteps: { some: { approverId: null, stepType: "MANAGER" as const } } }] : [])] };
}
/** An Approver sees only the contracts they decide on or have decided. The same rule as approverMayView. */
export const contractScope = (c: Ctx): Prisma.ContractWhereInput => ({ organizationId: c.org.id, ...(!c.buyer && { OR: [{ approverId: c.me.id }, { approvedById: c.me.id }, { status: "PENDING_APPROVAL" as const, approverId: null }] }) });

export const REQUEST = { lineItems: { select: { itemType: true, supplier: { select: { id: true, name: true, status: true, portalInvitedAt: true, portalSubmittedAt: true } } } }, watchers: { select: { userId: true } }, requestor: { select: { name: true } }, approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } }, purchaseOrders: { select: { id: true, poNumber: true, status: true, expectedDelivery: true, ...ORDERED, changes: WITH_APPROVAL.changes, supplierId: true, supplier: { select: { name: true, status: true } }, lineItems: { orderBy: LINE_ORDER, select: { itemType: true, description: true, quantity: true, unit: true, pricingType: true, unitPrice: true, lineTotal: true } } }, orderBy: { createdAt: "asc" } }, _count: { select: { lineItems: true } } } as const satisfies Prisma.RequisitionInclude;

async function request(c: Ctx, where: Prisma.RequisitionWhereInput): Promise<Found | null> {
  if (access("requests", c.who) !== "yes") return null;
  const r = await prisma.requisition.findFirst({ where: { ...where, organizationId: c.org.id }, include: { ...REQUEST, lineItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { supplier: { select: { id: true, name: true, status: true, riskLevel: true, portalInvitedAt: true, portalSubmittedAt: true, approvedAt: true } } } } } });
  const covering = await activeDelegators(c.me.id);
  if (!r || !canSeeRequisition(r, c.me, covering)) return null;
  const own = r.requestorId === c.me.id, waiting = withApprovers(r), mine = waiting && canDecide(r, c.me, covering), suppliers = suppliersOn(r.lineItems);
  const event = r.sourcingEventId && settingUp(r) ? await prisma.sourcingEvent.findFirst({ where: { id: r.sourcingEventId, organizationId: c.org.id }, select: { status: true, deadline: true, invites: { select: { status: true } } } }) : null;
  const award = (await awardsFor(c.org.id, [r])).get(r.id), price = priceNow(r, award), told = { ...r, approvalSteps: withAsked(r.approvalSteps, await peopleHere(c.org.id), { id: r.requestorId, name: r.requestor.name }), suppliers, award, contract: await contractNews(c.org.id, r), quotes: event && { status: event.status, asked: event.invites.length, received: event.invites.filter(i => i.status === "SUBMITTED").length, due: event.deadline } };
  const live = r.purchaseOrders.filter(p => p.status !== "CANCELLED"), chosen = [...new Set(price.from === "quote" ? [award!.supplier] : live.map(p => p.supplier?.name).filter((n): n is string => !!n))];
  const bought = boughtAs(r.lineItems, price.from === "orders" ? live.flatMap(p => p.lineItems) : price.from === "quote" ? award!.lines : []);
  const j = journey(told, { orders: c.buyer, sourcing: c.buyer && has(c, "SOURCING") }), since = askedAt(r) ?? r.createdAt;
  const no = r.approvalSteps.find(s => s.status === "REJECTED" && s.comment)?.comment;
  return {
    text: `${say(`"${r.title}": ${lower(headline(told))}`)}${mine ? " It's your turn to decide." : waiting ? ` It has been waiting ${age(since, c.now) === "just now" ? "less than an hour" : age(since, c.now)}.` : ""}${no ? ` The reason given was: "${no}"` : ""}`,
    facts: facts([["Asked for by", own ? "You" : r.requestor.name], ["Total", price.amount > 0 ? money(price.amount, price.currency) : "No price yet"], [settingUp(r) ? "Asked for" : "Approved for", price.from !== "request" && Number(r.totalAmount) > 0 && Number(r.totalAmount) !== price.amount && money(Number(r.totalAmount), r.currency)], ["Supplier", list(chosen.length ? chosen : suppliers.map(s => s.name)) || "Not chosen yet"], ["Needed by", r.requiredDate && day(r.requiredDate)], ["Category", r.category], ["Cost centre", r.costCenter]]),
    items: r.lineItems.slice(0, 4).map((l, i) => { const b = bought[i] ?? l; return { label: l.description, detail: l.pricingType === "AMOUNT" ? "Fixed price" : quantity(b), value: Number(b.lineTotal) > 0 ? money(Number(b.lineTotal), bought[i] ? price.currency : r.currency) : undefined }; }),
    journey: steps(j), note: r.lineItems.length > 4 ? `And ${some(r.lineItems.length - 4, "more item", "more items")}.` : undefined,
    links: [...(mine ? [{ label: "Decide now", href: `/approvals?open=${r.id}` }] : []), { label: `Open ${r.requisitionNumber}`, href: `/requisitions/${r.id}` }],
    next: [waiting ? "What happens if an approver doesn't answer?" : "", own && r.status === "REJECTED" ? "How do I raise a request again?" : "", own && waiting ? "Can I cancel or change a request?" : "", "Where are my requests?"].filter(Boolean).slice(0, 3),
    about: { area: "requests", record: { kind: "request", id: r.id } },
  };
}

async function order(c: Ctx, where: Prisma.PurchaseOrderWhereInput): Promise<Found | null> {
  if (access("orders", c.who) !== "yes") return null;
  const invoicing = c.buyer && has(c, "INVOICING");
  const o = await prisma.purchaseOrder.findFirst({ where: { AND: [where, orderScopeFor(c.me)], organizationId: c.org.id }, include: {
    supplier: { select: { name: true, status: true } }, site: { select: { name: true, city: true, state: true, postalCode: true, country: true } }, createdBy: { select: { name: true } }, requisition: { select: { ...WITH_APPROVAL.requisition.select, requestor: { select: { name: true } } } }, changes: WITH_APPROVAL.changes,
    lineItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] }, receipts: { where: { voidedAt: null }, orderBy: { receivedAt: "desc" }, include: { receivedBy: { select: { name: true } }, lines: { select: { quantityRejected: true } } } }, invoices: { select: { status: true } },
  } });
  if (!o) return null;
  const view = { ...o, receipts: o.receipts.map(r => ({ ...r, rejected: r.lines.reduce((s, l) => s + Number(l.quantityRejected), 0) })), unsigned: o.status === "DRAFT" && !!await contractBlocker(o) }, live = LIVE_ORDER.includes(o.status), receives = live && await mayReceive(c.me, o), late = daysLate(o, c.now);
  return {
    text: `${o.poNumber}: ${say(lower(orderHeadline(view, c.now)))}${receives && !late && o.receipts.length === 0 ? " When it arrives, record it in Inventory." : ""}`,
    facts: facts([["Supplier", o.supplier?.name ?? "Not chosen yet"], ["Ordered from", o.site && [o.site.name, placeText(o.site)].filter(Boolean).join(", ")], ["Total", Number(o.totalAmount) > 0 ? money(Number(o.totalAmount), o.currency) : "No price yet"], ["Due", o.expectedDelivery && day(o.expectedDelivery)], ["For", o.requisition && `${o.requisition.requestor.name}, ${o.requisition.requisitionNumber}`], ["Deliver to", o.deliveryAddress], ["Payment terms", o.paymentTerms], ["Invoices", invoicing && o.invoices.length > 0 && `${some(o.invoices.length, "invoice")}, ${o.invoices.filter(i => i.status === "PAID").length} paid`]]),
    items: o.lineItems.slice(0, 4).map(l => { const n = Number(l.quantity), got = Number(l.receivedQty); return { label: l.description, detail: [l.pricingType === "AMOUNT" ? "Fixed price" : quantity(l), live || got > 0 ? (got >= n ? (isService(l) ? "done" : "delivered") : got > 0 ? "partly delivered" : "") : ""].filter(Boolean).join(", "), value: Number(l.lineTotal) > 0 ? money(Number(l.lineTotal), o.currency) : undefined }; }),
    journey: steps(orderJourney(view, invoicing, c.now)), note: o.lineItems.length > 4 ? `And ${some(o.lineItems.length - 4, "more item", "more items")}.` : undefined,
    links: [{ label: `Open ${o.poNumber}`, href: `/purchase-orders/${o.id}` }, ...(receives ? [{ label: "Say what arrived", href: `/inventory/orders/${o.id}` }] : [])],
    next: [receives ? (c.buyer ? "How do I record a delivery?" : "How do I say something has arrived?") : "", c.buyer && o.status === "DRAFT" ? "How do I send an order?" : "", receives ? "How do I change or cancel an order?" : "", c.buyer ? "Which orders are late?" : "Where are my requests?"].filter(Boolean).slice(0, 3),
    about: { area: "orders", record: { kind: "order", id: o.id } },
  };
}

async function invoice(c: Ctx, where: Prisma.InvoiceWhereInput): Promise<Found | null> {
  if (access("invoices", c.who) !== "yes") return null;
  const i = await prisma.invoice.findFirst({ where: { AND: [where], organizationId: c.org.id }, include: { supplier: { select: { name: true } }, createdBy: { select: { name: true } }, purchaseOrder: { select: { poNumber: true, siteId: true } } } });
  if (!i) return null;
  // Where its money goes is for the people who pay, as on its page. Once paid, it's where it went.
  const book = await payBook(i.supplierId), from = book.from(i.siteId, i.purchaseOrder?.siteId), to = book.to(from?.id), into = !c.buyer || i.status === "REJECTED" ? null : i.status === "PAID" ? i.paidInto : to.kind === "account" ? `${to.account.text}, ${to.site ? `${to.site}'s own account` : "the supplier's own account"}` : to.kind === "hold" ? `Nowhere yet. ${holdText(to)}` : null;
  const by = i.approvedById ? await prisma.user.findFirst({ where: { id: i.approvedById, organizationId: c.org.id }, select: { name: true } }) : null;
  const problems = ((i.matchResult as unknown as MatchResult | null)?.issues ?? []).filter(x => x.blocking), v = { ...i, approvedBy: by?.name ?? null, problems: problems.length }, late = daysOverdue(i, c.now), held = i.status === "EXCEPTION";
  return {
    text: `Invoice ${i.invoiceNumber} from ${withSite(i.supplier.name, from)}: ${say(lower(invoiceHeadline(v)))}${late ? ` It's ${some(late, "day")} overdue.` : ""}`,
    items: held ? problems.slice(0, 5).map(p => ({ label: p.message })) : undefined,
    facts: facts([["Total", money(Number(i.totalAmount), i.currency)], ["Order", i.purchaseOrder?.poNumber ?? "None"], ["Invoice date", day(i.invoiceDate)], ["Due", i.dueDate && day(i.dueDate)], [i.status === "PAID" ? "Paid into" : "To be paid into", into], ["Our number", i.internalNumber]]),
    journey: steps(invoiceJourney(v, c.now)),
    note: held ? (c.me.role === "ADMIN" ? "It's checked again by itself when a delivery is recorded. You can also approve it as it is, with a reason." : "It's checked again by itself when a delivery is recorded. Only an Admin can approve it as it is.") : undefined,
    links: [{ label: `Open invoice ${i.invoiceNumber}`, href: `/invoices/${i.id}` }], next: [held ? "How does invoice matching work?" : "How do I approve or pay an invoice?", "What do we have to pay?"],
    about: { area: "invoices", record: { kind: "invoice", id: i.id } },
  };
}

async function sourcing(c: Ctx, where: Prisma.SourcingEventWhereInput): Promise<Found | null> {
  if (access("sourcing", c.who) !== "yes") return null;
  const e = await prisma.sourcingEvent.findFirst({ where: { AND: [where], organizationId: c.org.id }, include: { owner: { select: { name: true } }, items: { select: { id: true } }, invites: { orderBy: { createdAt: "asc" }, select: { id: true, name: true, status: true, invitedAt: true, supplier: { select: { status: true } }, bid: { select: { totalAmount: true, leadTimeDays: true } } } } } });
  if (!e) return null;
  const [req, contract, po] = await Promise.all([
    e.requisitionId ? prisma.requisition.findFirst({ where: { id: e.requisitionId, organizationId: c.org.id }, select: { id: true, requisitionNumber: true, status: true, customFieldAnswers: true } }).then(r => r && { id: r.id, requisitionNumber: r.requisitionNumber, stage: requestStage(r) }) : null,
    e.awardedContractId ? prisma.contract.findFirst({ where: { id: e.awardedContractId, organizationId: c.org.id }, select: { id: true, contractNumber: true } }) : null,
    e.awardedPoId ? prisma.purchaseOrder.findFirst({ where: { id: e.awardedPoId, organizationId: c.org.id }, select: { id: true, poNumber: true } }) : null,
  ]);
  const v = { ...e, items: e.items.length, invites: e.invites.map(i => ({ ...i, quoted: !!i.bid })), request: req, contract, order: po, onboarding: e.invites.find(i => i.id === e.awardedInviteId)?.supplier?.status !== "ACTIVE" }, passed = e.status === "OPEN" && !!e.deadline && e.deadline < c.now;
  const bids = [...e.invites].sort((a, b) => Number(a.bid?.totalAmount ?? Infinity) - Number(b.bid?.totalAmount ?? Infinity));
  return {
    text: `"${e.title}": ${say(lower(sourcingHeadline(v)))}${passed ? " The due date has passed, so it's ready to compare." : ""}`,
    facts: facts([["Asking for", EVENT_TYPE_OPTIONS.find(([k]) => k === e.type)?.[1]], ["Quotes due", e.deadline && day(e.deadline)], ["Looked after by", e.owner.name], ["Items", String(e.items.length)]]),
    items: bids.slice(0, 6).map((i): Item => ({ label: i.name, detail: i.bid ? (i.bid.leadTimeDays != null ? `${some(i.bid.leadTimeDays, "day")} to deliver` : "No delivery time given") : i.status === "DECLINED" ? "Won't be quoting" : i.invitedAt ? "Hasn't answered yet" : "Not asked yet", value: i.bid ? money(Number(i.bid.totalAmount), e.currency) : undefined, status: i.id === e.awardedInviteId ? { label: "Chosen", tone: "good" } : undefined })),
    journey: steps(sourcingJourney(v, c.now)), links: [{ label: `Open ${e.eventNumber}`, href: `/sourcing/${e.id}` }],
    next: [e.status === "OPEN" ? "How do I give suppliers more time?" : "", e.status === "EVALUATION" || passed ? "How do I choose a supplier?" : "", "What's out for quotes?"].filter(Boolean), about: { area: "sourcing", record: { kind: "sourcing", id: e.id } },
  };
}

async function contract(c: Ctx, where: Prisma.ContractWhereInput): Promise<Found | null> {
  if (access("contracts", c.who) !== "yes") return null;
  const k = await prisma.contract.findFirst({ where: { AND: [where], organizationId: c.org.id }, include: { supplier: { select: { name: true, status: true } }, owner: { select: { name: true } }, signatories: { select: { party: true, name: true, status: true } }, versions: { orderBy: { versionNumber: "desc" }, select: { source: true, createdByName: true } } } });
  if (!k || (!c.buyer && !approverMayView(k, c.me.id))) return null;
  const people = await prisma.user.findMany({ where: { organizationId: c.org.id, id: { in: [k.approvedById, k.approverId].filter((x): x is string => !!x) } }, select: { id: true, name: true } }), name = (id: string | null) => people.find(p => p.id === id)?.name ?? null;
  const v = { ...k, approvedBy: name(k.approvedById), approver: name(k.approverId) }, end = ending(k, c.now), todo = k.status === "DRAFT" ? beforeApproval(k, (await prisma.contractVersion.findFirst({ where: { contractId: k.id, versionNumber: k.currentVersion }, select: { body: true } }))?.body ?? "").filter(x => !x.done) : [];
  return {
    text: `"${k.title}": ${say(lower(contractHeadline(v, c.now)))}${end?.soon ? (end.noticePassed ? ` The last day to give notice was ${day(end.noticeBy)}.` : ` The last day to give notice is ${day(end.noticeBy)}.`) : ""}`,
    facts: facts([["Supplier", k.supplier?.name ?? "Not chosen yet"], ["Kind", contractType(k.type)], ["Value", k.value != null && money(Number(k.value), k.currency)], ["Starts", k.startDate && day(k.startDate)], ["Ends", k.endDate ? `${day(k.endDate)}${k.autoRenew ? ", then renews by itself" : ""}` : "No end date"], ["Owner", k.owner.name]]),
    items: todo.length ? todo.map(x => ({ label: x.text, status: { label: "To do", tone: "waiting" as const } })) : k.status === "PENDING_SIGNATURE" ? k.signatories.map(s => ({ label: s.name, detail: s.party === "BUYER" ? c.org.name : k.supplier?.name, status: s.status === "SIGNED" ? { label: "Signed", tone: "good" as const } : { label: "Not yet", tone: "waiting" as const } })) : undefined,
    journey: steps(contractJourney(v, c.now)), links: [{ label: `Open ${k.contractNumber}`, href: `/contracts/${k.id}` }],
    next: c.buyer ? [k.status === "ACTIVE" ? "What happens when a contract ends?" : "How do I get a contract signed?", "Which contracts end soon?"] : ["What's waiting for me?"], about: { area: "contracts", record: { kind: "contract", id: k.id } },
  };
}

async function supplier(c: Ctx, where: Prisma.SupplierWhereInput, about: "suppliers" | "onboarding" | "risk" | "tprm" = "suppliers"): Promise<Found | null> {
  const s = await prisma.supplier.findFirst({ where: { AND: [where], organizationId: c.org.id }, omit: { portalTokenHash: true }, include: { requestedBy: { select: { name: true } }, assignedUser: { select: { name: true } } } });
  if (!s) return null;
  const onboarding = has(c, "SUPPLIER_RISK"), rights = supplierRights(c.me, s, await canEditSupplier(c.me, s)), insight = onboarding && rights.insight, open = { label: `Open ${s.name}`, href: `/suppliers/${s.id}` }, memory = { area: about, record: { kind: "supplier" as const, id: s.id } };
  const b = insight ? s.riskBreakdown as unknown as RiskBreakdown | null : null;
  const file = c.buyer && has(c, "TPRM") && onboarding ? { label: "Open their risk file", href: `/risk/${s.id}` } : null;
  if (about === "tprm" && file) {
    const [rounds, problems] = await Promise.all([prisma.riskAssessment.findMany({ where: { supplierId: s.id, status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 4, select: { status: true, dueDate: true, createdById: true, decision: true, decidedAt: true, decidedByName: true, decisionNote: true } }), prisma.riskFinding.count({ where: { supplierId: s.id, status: { not: "CLOSED" } } })]);
    const last = rounds.find(r => r.status === "DECIDED"), now = standing(rounds.find(r => OPEN.includes(r.status)), last, c.now);
    return {
      text: now.key === "none" ? `${s.name} hasn't been assessed yet.` : `${s.name}: ${now.text.charAt(0).toLowerCase()}${now.text.slice(1)}.${last?.decisionNote && now.key === "decided" ? ` ${last.decidedByName} wrote: "${last.decisionNote}"` : ""}`,
      facts: facts([["Exposure", s.exposure && EXPOSURE_WORDS[s.exposure]], ["Risk rating", b && RISK_WORDS[b.riskLevel]?.label], ["Problems to fix", problems ? String(problems) : "None"], ["Next review", s.riskReviewDue && day(s.riskReviewDue)]]),
      links: [{ ...file, href: `${file.href}?tab=assessment` }], next: ["Why do they have this risk rating?", "How do I assess a supplier?"], about: memory,
    };
  }
  if (about === "risk" || about === "tprm") {
    if (!onboarding) return { text: "Risk checks aren't part of your workspace's plan.", links: [open], about: memory };
    if (!rights.insight) return { text: "Risk ratings are only shown to Procurement, approvers and whoever asked for the supplier.", links: [open], about: memory };
    if (!b) return { text: `${s.name} hasn't been rated yet. That happens once they've filled in their details.`, links: [open], next: ["How is a supplier's risk worked out?"], about: memory };
    const top = [...b.domains].sort((x, y) => y.score - x.score).filter(d => d.score >= 25).slice(0, 5), problems = await prisma.riskFinding.count({ where: { supplierId: s.id, status: { not: "CLOSED" } } });
    return {
      text: `${b.knockOut ? `${s.name} is rated critical, because of a confirmed sanctions match.` : `${s.name} is rated ${b.riskLevel.toLowerCase()} risk.`} ${top.length ? "This is what counts most:" : "Nothing on file stands out."}`,
      items: top.map(d => ({ label: d.domain, detail: d.rationale[0] ? say(upper(d.rationale[0])) : undefined, status: d.score >= 50 ? { label: d.score >= 75 ? "Critical" : "High", tone: "bad" as const } : { label: "Medium", tone: "waiting" as const } })),
      facts: facts([["Problems to fix", problems ? String(problems) : "None"], ["Last checked", s.lastRiskReview && day(s.lastRiskReview)], ["Next check", s.nextReassessmentDue && day(s.nextReassessmentDue)]]),
      links: [file ?? open], next: ["How is a supplier's risk worked out?", ...(c.buyer ? ["How do I record a problem or accept a risk?"] : [])], about: memory,
    };
  }
  const pending = s.status === "PENDING_APPROVAL", missing = onboarding && pending ? (await checklistFor(s.id))?.checklist.missing ?? [] : [];
  const mine = { organizationId: c.org.id, supplierId: s.id, ...orderScopeFor(c.me) }, buys = has(c, "INTAKE_TO_PO");
  const [toCheck, live, contracts, sites] = await Promise.all([
    insight && pending ? prisma.supplierDocument.count({ where: { supplierId: s.id, status: "PENDING" } }) : 0, buys ? prisma.purchaseOrder.count({ where: { ...mine, status: { in: LIVE_ORDER as never } } }) : 0,
    rights.manage && has(c, "CONTRACTS") ? prisma.contract.count({ where: { organizationId: c.org.id, supplierId: s.id, status: "ACTIVE" } }) : 0,
    prisma.supplierSite.count({ where: { supplierId: s.id } }),
  ]);
  const state = { onboarding, missing: missing.length, toCheck, manage: rights.manage, own: rights.manage ? ownChange(s, c.me.id) : null };
  return {
    text: `${s.name}: ${say(lower(supplierHeadline(s, state)))}${missing.length && rights.insight ? " This is still to come:" : ""}`,
    items: rights.insight ? missing.slice(0, 8).map(m => ({ label: m.label, detail: [m.group, m.status === "invalid" ? m.detail : ""].filter(Boolean).join(". ") })) : undefined,
    facts: facts([["Category", s.category], ["Contact", [s.contactName, s.contactEmail].filter(Boolean).join(", ")], ["Risk", b && RISK_WORDS[b.riskLevel]?.label], ["Payment terms", s.paymentTerms], ["Sites", sites > 1 && String(sites)], [isBuyer(c.me.role) || c.me.role === "APPROVER" ? "Open orders" : "Your open orders", buys && !pending && String(live)], ["Contracts in force", contracts > 0 && String(contracts)], ["Looked after by", s.assignedUser?.name], ["Asked for by", pending && s.requestedBy?.name]]),
    journey: pending ? steps(supplierJourney(s, state, c.now)) : undefined, note: missing.length > 8 && rights.insight ? `And ${missing.length - 8} more.` : undefined, links: [open],
    next: [sites > 1 ? "Which sites do they have?" : "", insight ? "Why do they have this risk rating?" : "", pending && c.buyer && onboarding ? "How do I send or resend the onboarding link?" : "", buys && !pending ? "What have we ordered from them?" : "", pending && onboarding ? "How does supplier onboarding work?" : ""].filter(Boolean).slice(0, 3), about: memory,
  };
}

/** Everything about one record, or null when it isn't there for this person. */
export function describeRecord(c: Ctx, kind: RecordKind, by: { id?: string; number?: string }, about?: string): Promise<Found | null> {
  const id = by.id !== undefined;
  switch (kind) {
    case "request": return request(c, id ? { id: by.id } : { requisitionNumber: by.number });
    case "order": return order(c, id ? { id: by.id } : { poNumber: by.number });
    case "invoice": return invoice(c, id ? { id: by.id } : { OR: [{ internalNumber: by.number }, { invoiceNumber: by.number }] });
    case "sourcing": return sourcing(c, id ? { id: by.id } : { eventNumber: by.number });
    case "contract": return contract(c, id ? { id: by.id } : { contractNumber: by.number });
    case "supplier": return supplier(c, id ? { id: by.id } : { code: by.number }, about === "risk" || about === "onboarding" || about === "tprm" ? about : "suppliers");
  }
}
export const STATUS_OF = { request: REQUISITION_STATUS, order: ORDER_STATUS, invoice: INVOICE_STATUS, sourcing: SOURCING_STATUS, contract: CONTRACT_STATUS, supplier: SUPPLIER_STATUS } as const;
