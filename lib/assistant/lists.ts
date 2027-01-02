import type { ContractStatus, InvoiceStatus, POStatus, Prisma, RequisitionStatus, SourcingStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { contractScope, describeRecord, REQUEST, requestScope } from "@/lib/assistant/records";
import { has, list, lower, narrow, quoted, some, sums, upper, type Ctx } from "@/lib/assistant/context";
import type { Found, Item, RecordKind } from "@/lib/assistant/types";
import type { Ask, Period } from "@/lib/assistant/understand";
import { approvalQueue } from "@/lib/approval-queue";
import { notNow, ORDERABLE, SOURCE } from "@/lib/catalog-sites";
import { withSite } from "@/lib/supplier-sites";
import { CONTRACT_STATUS, contractHeadline, ending } from "@/lib/contract-rules";
import { expireContracts } from "@/lib/contracts";
import { monthToDate, needsLine, periodStart, shares } from "@/lib/dashboard-numbers";
import { DOC_TYPE_LABELS } from "@/lib/onboarding-requirements";
import { age, ago, day, money } from "@/lib/format";
import { daysOverdue, INVOICE_STATUS } from "@/lib/invoice-rules";
import { approvalOf, hasNoPrice, WITH_APPROVAL } from "@/lib/order-approval";
import { daysLate } from "@/lib/order-journey";
import { LIVE_ORDER, ORDER_STATUS } from "@/lib/order-status";
import { RECEIPT_STATUS, stateOf } from "@/lib/receipts";
import { orderScopeFor } from "@/lib/permissions";
import { riskRegister, toDo } from "@/lib/tprm/overview";
import { priceNow } from "@/lib/request-amount";
import { awardsFor } from "@/lib/request-awards";
import { headline } from "@/lib/requisition-journey";
import { suppliersOn } from "@/lib/decision-facts";
import { askedAt, SETTING_UP, statusOf, WITH_APPROVERS } from "@/lib/before-approval";
import { IN_APPROVAL, REQUISITION_STATUS } from "@/lib/requisition-status";
import { SOURCING_STATUS, sourcingHeadline } from "@/lib/sourcing-rules";
import { DOC_STATUS, RISK_WORDS, SUPPLIER_STATUS } from "@/lib/supplier-rules";
import { convert, ratesNote, showIn } from "@/lib/rates";
import { changeWords, contractsFor, getToday, orderChangesFor } from "@/lib/today";
import type { LicenseModule } from "@prisma/client";

// Many records at once: how many of each, and the ones worth looking at first. The views are the pages' own, so the
// numbers here are the numbers there.

const SHOWN = 5, DAY = 86_400_000;
type View<W> = { key: string; label: string; where: W; order?: unknown };
const pick = <W>(views: View<W>[], key?: string) => views.find(v => v.key === key) ?? null;
/** Looks for a name in the state asked about, and if it isn't there, in any: "has it arrived?" is worth answering when it hasn't. */
async function within<V, F>(view: V | null, words: string[], look: (v: V | null) => Promise<F | null>): Promise<{ f: F | null; view: V | null }> {
  const f = await look(view);
  if (f || !view || !words.length) return { f, view };
  const any = await look(null);
  return any ? { f: any, view: null } : { f, view };
}
/** From when to when, in the server's own days. */
function range(p: Period, now: Date): { gte: Date; lt: Date } {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate(), monday = d - ((now.getDay() + 6) % 7);
  switch (p) {
    case "today": return { gte: new Date(y, m, d), lt: new Date(y, m, d + 1) };
    case "week": return { gte: new Date(y, m, monday), lt: new Date(y, m, monday + 7) };
    case "month": return { gte: new Date(y, m, 1), lt: new Date(y, m + 1, 1) };
    case "last-month": return { gte: new Date(y, m - 1, 1), lt: new Date(y, m, 1) };
    case "quarter": return { gte: periodStart(3, now), lt: new Date(y, m + 1, 1) };
    case "year": return { gte: new Date(y, 0, 1), lt: new Date(y + 1, 0, 1) };
    case "last-year": return { gte: new Date(y - 1, 0, 1), lt: new Date(y, 0, 1) };
  }
}
const WHEN: Record<Period, string> = { today: "today", week: "this week", month: "this month", "last-month": "last month", quarter: "in the last three months", year: "this year", "last-year": "last year" };
const url = (path: string, view?: string) => (view ? `${path}?view=${view}` : path);
const more = (n: number, word: string, href: string) => (n > SHOWN ? [{ label: `See all ${n} ${word}`, href }] : [{ label: `Open ${word}`, href }]);
/** Said when the names in a question match nothing, before showing everything instead. */
const missed = (words: string[], shown: string) => `I found nothing for ${quoted(words)}, so this is ${shown}. `;
/** One match is described in full rather than listed. */
async function only(c: Ctx, kind: RecordKind, n: number, first: { id: string } | undefined, narrowed: boolean) { return n === 1 && narrowed && first ? describeRecord(c, kind, { id: first.id }) : null; }

// ─── Requests ────────────────────────────────────────────────────────────────

export async function requests(c: Ctx, a: Ask): Promise<Found> {
  // The list shows the buying team everyone's and anyone else their own. Looking for one by name reaches those they approve too.
  const mine = !c.buyer || a.mine, base: Prisma.RequisitionWhereInput = { organizationId: c.org.id, ...(mine && { requestorId: c.me.id }) };
  const views: View<Prisma.RequisitionWhereInput>[] = [
    { key: "draft", label: "Drafts", where: { status: "DRAFT" } }, { key: "approval", label: "In approval", where: WITH_APPROVERS, order: { submittedAt: "asc" } },
    { key: "before", label: "Before approval", where: SETTING_UP, order: { submittedAt: "asc" } },
    { key: "approved", label: "Approved and ordered", where: { status: { in: ["APPROVED", "PO_CREATED"] } } }, { key: "closed", label: "Not approved", where: { status: { in: ["REJECTED", "CANCELLED"] } } },
  ];
  const wide = a.words.length ? await requestScope(c) : base, by = a.record?.kind === "supplier" ? { lineItems: { some: { supplierId: a.record.id } } } : {}, span = a.period && range(a.period, c.now), dated: Prisma.RequisitionWhereInput = span ? { createdAt: span } : {};
  const { f, view } = await within(pick(views, a.view), a.words, view => narrow(a.words, ["title", "requisitionNumber", "category", "description", "department", "requestor.name"], n => prisma.requisition.count({ where: { AND: [wide, n, view?.where ?? {}, by] } })));
  const where: Prisma.RequisitionWhereInput = { AND: [f ? wide : base, f ?? {}, view?.where ?? {}, by, dated] };
  const [n, rows, counts, open] = await Promise.all([
    prisma.requisition.count({ where }), prisma.requisition.findMany({ where, include: REQUEST, orderBy: (view?.order ?? { createdAt: "desc" }) as never, take: SHOWN }),
    Promise.all(views.map(v => prisma.requisition.count({ where: { AND: [base, v.where] } }))), prisma.requisition.findMany({ where: { AND: [base, views[1].where] }, include: REQUEST, orderBy: { submittedAt: "asc" }, take: 1 }),
  ]);
  const one = await only(c, "request", n, rows[0], !!f);
  if (one) return one;
  const awards = await awardsFor(c.org.id, rows);
  const asItem = (r: (typeof rows)[number]): Item => { const award = awards.get(r.id), price = priceNow(r, award); return { label: r.title, href: `/requisitions/${r.id}`, detail: [r.requisitionNumber, mine && !f ? "" : r.requestor.name, headline({ ...r, award, suppliers: suppliersOn(r.lineItems) })].filter(Boolean).join(". "), value: price.amount > 0 ? money(price.amount, price.currency) : undefined, status: REQUISITION_STATUS[statusOf(r)] }; };
  const start = { label: "New request", href: "/intake" }, total = counts.reduce((s, x) => s + x, 0), you = mine ? "You have" : "There are";
  if (total === 0 && !f) return { text: mine ? "You haven't raised any requests yet." : "Nobody has raised a request yet.", links: [start], next: ["How do I raise a request?"], about: { area: "requests" } };
  const oldest = open[0], wait = oldest && `The oldest, "${oldest.title}", has waited ${age(askedAt(oldest) ?? oldest.createdAt, c.now)} and is ${lower(headline(oldest)).replace(/ to approve$/, "")}.`;
  if (span) return { text: `${n ? `${some(n, "request")} ${n === 1 ? "was" : "were"}` : "No requests were"} raised ${WHEN[a.period!]}${f ? ` for ${quoted(a.words)}` : mine ? " by you" : ""}${view && n ? `, counting only ${lower(view.label)}` : ""}.`, items: rows.map(asItem), links: [{ label: "Open requisitions", href: url("/requisitions", view?.key) }], next: ["Which requests are waiting for approval?"], about: { area: "requests" } };
  const what = view ? ({ draft: "draft", before: "request still getting quotes or a supplier approved", approval: "request waiting for approval", approved: "request approved or ordered", closed: "request that wasn't approved" } as Record<string, string>)[view.key] : "", plural = view ? ({ draft: "drafts", before: "requests still getting quotes or a supplier approved", approval: "requests waiting for approval", approved: "requests approved or ordered", closed: "requests that weren't approved" } as Record<string, string>)[view.key] : "";
  const text = f ? `I found ${some(n, "request")} for ${quoted(a.words)}.`
    : view ? (n ? `${n === 1 ? you.replace("are", "is") : you} ${some(n, what, plural)}.${view.key === "approval" ? ` ${wait}` : ""}` : `${mine ? "You have" : "There are"} no ${plural}.`)
    : `${you.replace("are", total === 1 ? "is" : "are")} ${some(total, "request")}${counts[1] ? `, ${counts[1]} of them waiting for approval` : counts[0] ? `, ${counts[0]} not submitted yet` : ""}.${counts[1] ? ` ${wait}` : ""}${n > SHOWN ? " These are the latest:" : ""}`;
  return {
    text: `${a.words.length && !f ? missed(a.words, mine ? "all of yours" : "everything") : ""}${text}`,
    counts: view || f ? undefined : views.map((v, i) => ({ label: v.label, n: counts[i], href: `${url("/requisitions", v.key)}${c.buyer && mine ? "&from=me" : ""}` })),
    items: rows.map(asItem),
    links: f ? [] : more(n, "requisitions", `${url("/requisitions", view?.key)}${c.buyer && mine ? `${view ? "&" : "?"}from=me` : ""}`), next: [view?.key === "approval" ? "What happens if an approver doesn't answer?" : "Which requests are waiting for approval?", "How do I raise a request?"], about: { area: "requests" },
  };
}

// ─── Waiting for this person ─────────────────────────────────────────────────

export async function approvals(c: Ctx, text: string): Promise<Found> {
  const signs = c.me.role !== "REQUESTOR", buys = has(c, "INTAKE_TO_PO"), me = { id: c.me.id, role: c.me.role, organizationId: c.org.id };
  const [queue, changes, contracts, covering, self] = await Promise.all([
    buys ? approvalQueue(me) : [], signs && buys ? orderChangesFor(me) : [], signs && has(c, "CONTRACTS") ? contractsFor(me) : [],
    prisma.user.findMany({ where: { organizationId: c.org.id, delegateId: c.me.id, outOfOfficeUntil: { gt: c.now } }, select: { name: true, outOfOfficeUntil: true } }),
    prisma.user.findUnique({ where: { id: c.me.id }, select: { delegateId: true, outOfOfficeUntil: true } }),
  ]);
  const cover = self?.delegateId && self.outOfOfficeUntil && self.outOfOfficeUntil > c.now ? await prisma.user.findFirst({ where: { id: self.delegateId, organizationId: c.org.id }, select: { name: true } }) : null;
  const items = [
    ...queue.map(s => ({ since: askedAt(s.requisition) ?? s.requisition.createdAt, item: { label: s.requisition.title, href: buys ? `/approvals?open=${s.requisition.id}` : undefined, detail: `Request from ${s.requisition.requestorId === c.me.id ? "you" : s.requisition.requestor.name}, waiting ${age(askedAt(s.requisition) ?? s.requisition.createdAt, c.now)}`, value: Number(s.requisition.totalAmount) > 0 ? money(Number(s.requisition.totalAmount), s.requisition.currency) : undefined, ...(s.requisition.policyException && { status: { label: "Exception to policy", tone: "waiting" as const } }) } satisfies Item })),
    ...changes.map(x => ({ since: x.createdAt, item: { label: changeWords(x).title, href: `/purchase-orders/${x.purchaseOrderId}`, detail: changeWords(x).detail, value: money(Number(x.totalAfter), x.purchaseOrder.currency) } satisfies Item })),
    ...contracts.map(k => ({ since: k.updatedAt, item: { label: k.title, href: `/contracts/${k.id}`, detail: `Contract ${k.contractNumber}`, value: k.value != null ? money(Number(k.value), k.currency) : undefined } satisfies Item })),
  ].sort((x, y) => x.since.getTime() - y.since.getTime());
  const kinds = list([queue.length ? some(queue.length, "request") : "", changes.length ? some(changes.length, "order") : "", contracts.length ? some(contracts.length, "contract") : ""].filter(Boolean)), slow = items.filter(i => c.now.getTime() - i.since.getTime() >= 3 * DAY).length;
  const away = [...(cover ? [`${cover.name} is covering for you until ${day(self!.outOfOfficeUntil!)}.`] : []), ...covering.map(x => `You're covering for ${x.name} until ${day(x.outOfOfficeUntil!)}.`)];
  if (/\b(cover|away|holiday|out of office|delegat)/i.test(text)) return { text: away.join(" ") || "Nobody is covering for you, and you aren't covering for anyone.", links: [{ label: "My approvals", href: "/approvals" }], next: ["Who covers for me when I'm away?", "What's waiting for me?"], about: { area: "approvals" } };
  return {
    text: items.length ? `${upper(kinds)} ${items.length === 1 ? "is" : "are"} waiting for you${slow ? `, ${slow === items.length ? (slow === 1 ? "for more than three days already" : "all for more than three days") : `${slow} for more than three days`}` : ""}.` : signs ? "Nothing is waiting for your approval." : "Nothing is waiting for your approval. Requests are approved by people with the Approver, Procurement or Admin role.",
    items: items.slice(0, SHOWN).map(i => i.item), note: away.join(" ") || undefined,
    links: signs && buys ? more(items.length, "approvals", "/approvals") : [], next: items.length ? ["How do I approve or reject something?", "Who covers for me when I'm away?"] : ["Where are my requests?", ...(signs ? ["Who covers for me when I'm away?"] : [])], about: { area: "approvals" },
  };
}

// ─── Orders ──────────────────────────────────────────────────────────────────

export async function orders(c: Ctx, a: Ask): Promise<Found> {
  const LIVE = LIVE_ORDER as POStatus[], base: Prisma.PurchaseOrderWhereInput = { organizationId: c.org.id, ...orderScopeFor(c.me), ...(a.mine && c.me.role !== "REQUESTOR" && { requisition: { requestorId: c.me.id } }) };
  const views: View<Prisma.PurchaseOrderWhereInput>[] = [
    { key: "approval", label: "In approval", where: { status: "DRAFT", OR: [{ requisition: { status: { in: [...IN_APPROVAL] } } }, { changes: { some: { status: "PENDING" } } }] } },
    { key: "send", label: "To send", where: { status: "DRAFT", changes: { none: { status: "PENDING" } }, OR: [{ requisitionId: null }, { requisition: { status: { notIn: [...IN_APPROVAL] } } }] }, order: { createdAt: "asc" } },
    { key: "waiting", label: "Awaiting delivery", where: { status: { in: LIVE } }, order: { expectedDelivery: { sort: "asc", nulls: "last" } } },
    { key: "late", label: "Late", where: { status: { in: LIVE }, expectedDelivery: { lt: new Date(c.now.getTime() - DAY) } }, order: { expectedDelivery: "asc" } },
    { key: "done", label: "Received", where: { status: { in: ["RECEIVED", "CLOSED"] } } },
  ];
  const by = a.record?.kind === "supplier" ? { supplierId: a.record.id } : {};
  const { f, view } = await within(pick(views, a.view), a.words, view => narrow(a.words, ["poNumber", "supplier.name", "requisition.title", "requisition.category", "requisition.requestor.name"], n => prisma.purchaseOrder.count({ where: { AND: [base, n, view?.where ?? {}, by] } })));
  // What's on its way is dated by when it's due, anything else by when it was raised.
  const span = a.period && range(a.period, c.now), coming = !!span && (view?.key === "waiting" || view?.key === "late"), dated: Prisma.PurchaseOrderWhereInput = span ? (coming ? { expectedDelivery: span } : { createdAt: span }) : {};
  const where: Prisma.PurchaseOrderWhereInput = { AND: [base, f ?? {}, view?.where ?? {}, by, dated] };
  const [n, rows, counts, value, who] = await Promise.all([
    prisma.purchaseOrder.count({ where }), prisma.purchaseOrder.findMany({ where, orderBy: (view?.order ?? { createdAt: "desc" }) as never, take: SHOWN, select: { id: true, poNumber: true, status: true, createdAt: true, expectedDelivery: true, supplier: { select: { name: true } }, ...WITH_APPROVAL } }),
    Promise.all(views.map(v => prisma.purchaseOrder.count({ where: { AND: [base, v.where] } }))), prisma.purchaseOrder.groupBy({ by: ["currency"], where: { AND: [where, { status: { not: "CANCELLED" } }] }, _sum: { totalAmount: true } }),
    a.record?.kind === "supplier" ? prisma.supplier.findFirst({ where: { id: a.record.id, organizationId: c.org.id }, select: { name: true } }) : null,
  ]);
  const one = await only(c, "order", n, rows[0], !!f);
  if (one) return one;
  const worth = sums(value.map(v => ({ currency: v.currency, amount: v._sum.totalAmount }))), whose = c.me.role === "REQUESTOR" || a.mine ? " of yours" : "", total = counts[0] + counts[1] + counts[2] + counts[4];
  const say: Record<string, [string, string]> = { approval: ["order is waiting for approval", "orders are waiting for approval"], send: ["order still has to be sent", "orders still have to be sent"], waiting: ["order is on its way", "orders are on their way"], late: ["order is late", "orders are late"], done: ["order has been delivered", "orders have been delivered"] };
  const text = span && !who && !f ? (n ? `${some(n, "order")}${whose} ${coming ? (n === 1 ? "is due" : "are due") : n === 1 ? "was raised" : "were raised"} ${WHEN[a.period!]}${worth ? `, worth ${worth}` : ""}.` : `Nothing${whose ? " of yours" : ""} ${coming ? "is due" : "was ordered"} ${WHEN[a.period!]}.`)
    : who || f ? (n ? `I found ${some(n, "order")} ${who ? `from ${who.name}` : `for ${quoted(a.words)}`}${worth ? `, worth ${worth}` : ""}.` : `There are no orders from ${who?.name ?? "them"}${whose ? " for you" : ""}.`)
    : view ? (n ? `${n} ${(whose ? say[view.key][n === 1 ? 0 : 1].replace(/^orders?/, m => `${m}${whose}`) : say[view.key][n === 1 ? 0 : 1])}${worth && view.key !== "done" ? `, worth ${worth}` : ""}.` : view.key === "late" ? "Nothing is late." : `No ${say[view.key][1].replace(/^orders/, m => `${m}${whose}`)}.`)
    : total ? `${counts[2] ? `${some(counts[2], "order")}${whose} ${counts[2] === 1 ? "is" : "are"} on ${counts[2] === 1 ? "its" : "their"} way${counts[3] ? `, and ${counts[3]} ${counts[3] === 1 ? "is" : "are"} late` : ", and nothing is late"}.` : `No orders${whose} are on their way.`}${c.buyer && counts[1] ? ` ${some(counts[1], "order")} still ${counts[1] === 1 ? "has" : "have"} to be sent.` : ""} These are the latest:`
    : `There are no orders${whose} yet. An order is made once a request is approved.`;
  return {
    text: `${a.words.length && !f ? missed(a.words, whose ? "all of yours" : "everything") : ""}${text}`,
    counts: view || f || who || span || !total ? undefined : views.map((v, i) => ({ label: v.label, n: counts[i], href: c.buyer ? url("/purchase-orders", v.key) : undefined })),
    items: rows.map(o => { const late = daysLate(o, c.now), ap = o.status === "DRAFT" ? approvalOf(o) : "given"; return { label: `${o.poNumber}${o.supplier ? `, ${o.supplier.name}` : ""}`, href: `/purchase-orders/${o.id}`, detail: [o.requisition?.title, late ? `${some(late, "day")} late` : LIVE.includes(o.status) && o.expectedDelivery ? `due ${day(o.expectedDelivery)}` : o.status === "DRAFT" && ap === "given" ? (!o.supplier ? "no supplier chosen" : hasNoPrice(o) ? "needs a price" : "ready to send") : ""].filter(Boolean).join(", ") || undefined, value: Number(o.totalAmount) > 0 ? money(Number(o.totalAmount), o.currency) : undefined, status: late ? { label: "Late", tone: "bad" } : ap === "waiting" ? { label: "In approval", tone: "waiting" } : ap === "needed" ? { label: "Needs approval", tone: "waiting" } : ORDER_STATUS[o.status] }; }),
    links: c.buyer && !f && !who ? more(n, "orders", url("/purchase-orders", view?.key)) : c.buyer ? [] : [{ label: "Your requests", href: "/requisitions" }],
    next: c.buyer ? [view?.key === "late" ? "What still has to be sent?" : "Which orders are late?", "How do I record a delivery?", "How do I change or cancel an order?"] : ["How do I say something has arrived?", "Where are my requests?"], about: { area: "orders", ...(who && a.record && { record: a.record }) },
  };
}

// ─── Receipts ────────────────────────────────────────────────────────────────

/** What has been received, as the Inventory page lists it: everyone's for the buying team, their own for anyone else. */
export async function receipts(c: Ctx, a: Ask, text: string): Promise<Found> {
  if (a.view === "receive") return orders(c, { ...a, area: "orders", view: "waiting" });
  const scope = orderScopeFor({ id: c.me.id, role: c.buyer && !a.mine ? c.me.role : "REQUESTOR" });
  const base: Prisma.GoodsReceiptWhereInput = { organizationId: c.org.id, purchaseOrder: { AND: [scope, a.record?.kind === "supplier" ? { supplierId: a.record.id } : {}] } };
  const views: View<Prisma.GoodsReceiptWhereInput>[] = [
    { key: "full", label: "Fully received", where: { complete: true, voidedAt: null } }, { key: "part", label: "Partially received", where: { complete: false, voidedAt: null } }, { key: "voided", label: "Voided", where: { voidedAt: { not: null } } },
  ];
  const number = text.toUpperCase().match(/\bGR[-\s#]?(\d{5,})\b/)?.[1], words = number ? [`GR-${number}`] : a.words;
  const { f, view } = await within(pick(views, a.view), words, view => narrow(words, ["receiptNumber", "deliveryNote", "purchaseOrder.poNumber", "purchaseOrder.supplier.name", "purchaseOrder.requisition.title"], n => prisma.goodsReceipt.count({ where: { AND: [base, n, view?.where ?? {}] } })));
  if (number && !f) return { text: `I can't find GR-${number}, or you don't have access to it.`, links: [{ label: "Open Inventory", href: "/inventory?view=all" }], next: ["Show the latest receipts"] };
  const where: Prisma.GoodsReceiptWhereInput = { AND: [base, f ?? {}, view?.where ?? {}, a.period ? { receivedAt: range(a.period, c.now) } : {}] };
  const [n, rows, counts] = await Promise.all([
    prisma.goodsReceipt.count({ where }), prisma.goodsReceipt.findMany({ where, orderBy: { receivedAt: "desc" }, take: SHOWN, include: { receivedBy: { select: { name: true } }, purchaseOrder: { select: { poNumber: true, supplier: { select: { name: true } } } } } }),
    Promise.all(views.map(v => prisma.goodsReceipt.count({ where: { AND: [base, v.where] } }))),
  ]);
  const whose = c.buyer && !a.mine ? "" : " for your orders", kind = view ? `${lower(view.label)} ` : "", when = a.period ? ` ${WHEN[a.period]}` : "", one = rows[0];
  return {
    text: `${words.length && !f ? missed(words, whose ? "all of yours" : "everything") : ""}${number && one ? `${one.receiptNumber} is for ${one.purchaseOrder.poNumber}. ${one.receivedBy.name} recorded it ${ago(one.receivedAt, c.now)}${one.voidedAt ? `, and it was voided: "${one.voidReason}"` : ""}.` : n ? `There ${n === 1 ? "is" : "are"} ${some(n, `${kind}receipt`)}${whose}${when}. ${n > 1 ? "These are the latest:" : ""}`.trim() : `There are no ${kind}receipts${whose}${when}.`}`,
    counts: view || f || a.period || !n ? undefined : views.map((v, i) => ({ label: v.label, n: counts[i], href: url("/inventory", v.key) })),
    items: rows.map(r => ({ label: `${r.receiptNumber}${r.purchaseOrder.supplier ? `, ${r.purchaseOrder.supplier.name}` : ""}`, href: `/inventory/${r.id}`, detail: `${r.purchaseOrder.poNumber}, ${r.receivedBy.name}, ${ago(r.receivedAt, c.now)}`, status: RECEIPT_STATUS[stateOf(r)] })),
    links: [{ label: "Open Inventory", href: url("/inventory", view?.key ?? "all") }], next: ["How do I void a receipt?", c.buyer ? "Which orders are late?" : "How do I say something has arrived?"], about: { area: "inventory" },
  };
}

// ─── Invoices ────────────────────────────────────────────────────────────────

export async function invoices(c: Ctx, a: Ask): Promise<Found> {
  const today = new Date(Date.UTC(c.now.getUTCFullYear(), c.now.getUTCMonth(), c.now.getUTCDate())), s = (...x: InvoiceStatus[]) => ({ status: { in: x } }), base = { organizationId: c.org.id }, due = [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }];
  const views: View<Prisma.InvoiceWhereInput>[] = [
    { key: "fix", label: "To sort out", where: s("EXCEPTION", "RECEIVED"), order: due }, { key: "approve", label: "To approve", where: s("MATCHED"), order: due }, { key: "pay", label: "To pay", where: s("APPROVED"), order: due },
    { key: "late", label: "Overdue", where: { ...s("RECEIVED", "MATCHED", "EXCEPTION", "APPROVED"), dueDate: { lt: today } }, order: due }, { key: "paid", label: "Paid", where: s("PAID"), order: { paidAt: "desc" } }, { key: "rejected", label: "Rejected", where: s("REJECTED") },
  ];
  const by = a.record?.kind === "supplier" ? { supplierId: a.record.id } : {};
  const { f, view } = await within(pick(views, a.view), a.words, view => narrow(a.words, ["invoiceNumber", "internalNumber", "supplier.name", "purchaseOrder.poNumber"], n => prisma.invoice.count({ where: { AND: [base, n, view?.where ?? {}, by] } })));
  const span = a.period && range(a.period, c.now), dated: Prisma.InvoiceWhereInput = span ? (view?.key === "paid" ? { paidAt: span } : view?.key === "pay" || view?.key === "late" ? { dueDate: span } : { createdAt: span }) : {};
  const where: Prisma.InvoiceWhereInput = { AND: [base, f ?? {}, view?.where ?? {}, by, dated] };
  const [n, rows, counts, value, open] = await Promise.all([
    prisma.invoice.count({ where }), prisma.invoice.findMany({ where, orderBy: (view?.order ?? { createdAt: "desc" }) as never, take: SHOWN, select: { id: true, invoiceNumber: true, status: true, currency: true, totalAmount: true, dueDate: true, paidAt: true, createdAt: true, supplier: { select: { name: true } } } }),
    Promise.all(views.map(v => prisma.invoice.count({ where: { AND: [base, v.where] } }))), prisma.invoice.groupBy({ by: ["currency"], where, _sum: { totalAmount: true } }),
    prisma.invoice.groupBy({ by: ["currency"], where: { AND: [base, s("RECEIVED", "MATCHED", "EXCEPTION", "APPROVED")] }, _sum: { totalAmount: true }, _count: true }),
  ]);
  const one = await only(c, "invoice", n, rows[0], !!f);
  if (one) return one;
  const worth = sums(value.map(v => ({ currency: v.currency, amount: v._sum.totalAmount }))), unpaid = open.reduce((x, o) => x + o._count, 0), owed = sums(open.map(o => ({ currency: o.currency, amount: o._sum.totalAmount })));
  const say: Record<string, [string, string]> = { fix: ["invoice needs sorting out", "invoices need sorting out"], approve: ["invoice matches and is waiting to be approved", "invoices match and are waiting to be approved"], pay: ["invoice is approved and ready to pay", "invoices are approved and ready to pay"], late: ["invoice is overdue", "invoices are overdue"], paid: ["invoice has been paid", "invoices have been paid"], rejected: ["invoice was rejected", "invoices were rejected"] };
  const text = span && !f && !a.record ? (n ? `${some(n, "invoice")} ${n === 1 ? "was" : "were"} ${view?.key === "paid" ? "paid" : view?.key === "pay" || view?.key === "late" ? "due" : "added"} ${WHEN[a.period!]}, worth ${worth}.` : `No invoices were ${view?.key === "paid" ? "paid" : view?.key === "pay" || view?.key === "late" ? "due" : "added"} ${WHEN[a.period!]}.`)
    : f || a.record ? (n ? `I found ${some(n, "invoice")}${f ? ` for ${quoted(a.words)}` : " from them"}, worth ${worth}.` : "There are no invoices from them.")
    : view ? (n ? `${n} ${say[view.key][n === 1 ? 0 : 1]}, worth ${worth}.` : view.key === "late" ? "Nothing is overdue." : `No ${say[view.key][1]}.`)
    : unpaid ? `${some(unpaid, "invoice")} ${unpaid === 1 ? "isn't" : "aren't"} paid yet, worth ${owed}. ${upper(list([counts[0] ? `${counts[0]} ${counts[0] === 1 ? "needs" : "need"} sorting out` : "", counts[1] ? `${counts[1]} ${counts[1] === 1 ? "is" : "are"} waiting to be approved` : "", counts[2] ? `${counts[2]} ${counts[2] === 1 ? "is" : "are"} ready to pay` : ""].filter(Boolean)))}.${counts[3] ? ` ${counts[3]} ${counts[3] === 1 ? "is" : "are"} overdue.` : ""}`
    : "Every invoice has been dealt with.";
  return {
    text: `${a.words.length && !f ? missed(a.words, "everything") : ""}${text}`, counts: view || f || a.record || span ? undefined : views.map((v, i) => ({ label: v.label, n: counts[i], href: url("/invoices", v.key) })),
    items: rows.map(i => { const late = daysOverdue(i, c.now); return { label: `${i.supplier.name}, ${i.invoiceNumber}`, href: `/invoices/${i.id}`, detail: i.status === "PAID" ? (i.paidAt ? `Paid ${day(i.paidAt)}` : undefined) : late ? `${some(late, "day")} overdue` : i.dueDate ? `Due ${day(i.dueDate)}` : ago(i.createdAt, c.now), value: money(Number(i.totalAmount), i.currency), status: INVOICE_STATUS[i.status] }; }),
    links: f || a.record ? [] : more(n, "invoices", url("/invoices", view?.key)), next: [view?.key === "fix" ? "How does invoice matching work?" : "Which invoices are on hold?", view?.key === "pay" ? "How do I approve or pay an invoice?" : "What do we have to pay?", "Which invoices are overdue?"].filter(q => !(view?.key === "late" && /overdue/.test(q))), about: { area: "invoices" },
  };
}

// ─── Sourcing and contracts ──────────────────────────────────────────────────

export async function sourcing(c: Ctx, a: Ask): Promise<Found> {
  const s = (...x: SourcingStatus[]) => ({ status: { in: x } }), base = { organizationId: c.org.id };
  const views: View<Prisma.SourcingEventWhereInput>[] = [{ key: "prepare", label: "To send", where: s("DRAFT") }, { key: "open", label: "Out for quotes", where: s("OPEN"), order: { deadline: "asc" } }, { key: "decide", label: "To decide", where: s("EVALUATION"), order: { updatedAt: "asc" } }, { key: "done", label: "Supplier chosen", where: s("AWARDED") }, { key: "cancelled", label: "Cancelled", where: s("CANCELLED") }];
  const { f, view } = await within(pick(views, a.view), a.words, view => narrow(a.words, ["title", "eventNumber", "category", "invites.some.name"], n => prisma.sourcingEvent.count({ where: { AND: [base, n, view?.where ?? {}] } })));
  const where: Prisma.SourcingEventWhereInput = { AND: [base, f ?? {}, view?.where ?? {}] };
  const [n, rows, counts] = await Promise.all([
    prisma.sourcingEvent.count({ where }), prisma.sourcingEvent.findMany({ where, orderBy: (view?.order ?? { updatedAt: "desc" }) as never, take: SHOWN, include: { owner: { select: { name: true } }, items: { select: { id: true } }, invites: { select: { id: true, name: true, status: true, invitedAt: true, bid: { select: { id: true } } } } } }), Promise.all(views.map(v => prisma.sourcingEvent.count({ where: { AND: [base, v.where] } }))),
  ]);
  const one = await only(c, "sourcing", n, rows[0], !!f);
  if (one) return one;
  const total = counts.reduce((x, y) => x + y, 0), say: Record<string, [string, string]> = { prepare: ["is being prepared", "are being prepared"], open: ["is out for quotes", "are out for quotes"], decide: ["is waiting for you to choose a supplier", "are waiting for you to choose a supplier"], done: ["has a supplier chosen", "have a supplier chosen"], cancelled: ["was cancelled", "were cancelled"] };
  const text = f ? `I found ${some(n, "request for quotes", "requests for quotes")} for ${quoted(a.words)}.` : view ? (n ? `${n} ${say[view.key][n === 1 ? 0 : 1]}.` : `Nothing ${say[view.key][0].replace("waiting for you to choose a supplier", "waiting for a decision").replace("has a supplier chosen", "has been awarded yet")}.`)
    : total ? `${counts[1]} ${say.open[counts[1] === 1 ? 0 : 1]}, and ${counts[2]} ${say.decide[counts[2] === 1 ? 0 : 1]}.` : "You haven't asked any suppliers for quotes yet.";
  return {
    text: `${a.words.length && !f ? missed(a.words, "everything") : ""}${text}`, counts: view || f || !total ? undefined : views.map((v, i) => ({ label: v.label, n: counts[i], href: url("/sourcing", v.key) })),
    items: rows.map(e => ({ label: e.title, href: `/sourcing/${e.id}`, detail: [e.eventNumber, sourcingHeadline({ ...e, items: e.items.length, invites: e.invites.map(i => ({ ...i, quoted: !!i.bid })) }), e.status === "OPEN" && e.deadline ? `due ${day(e.deadline)}` : ""].filter(Boolean).join(". "), status: SOURCING_STATUS[e.status] })),
    links: f ? [] : [...more(n, "sourcing", url("/sourcing", view?.key)), ...(total ? [] : [{ label: "Ask for quotes", href: "/sourcing/new" }])], next: [view?.key === "decide" ? "How do I choose a supplier?" : "Which quotes need a decision?", "How do I ask for quotes?"], about: { area: "sourcing" },
  };
}

export async function contracts(c: Ctx, a: Ask): Promise<Found> {
  await expireContracts(c.org.id); // as the page does: an end date that has passed counts now
  const base = contractScope(c), s = (...x: ContractStatus[]) => ({ status: { in: x } });
  const live = await prisma.contract.findMany({ where: { AND: [base, { status: "ACTIVE", endDate: { not: null } }] }, select: { id: true, status: true, endDate: true, noticeDays: true } }), soon = live.filter(k => ending(k, c.now)?.soon).map(k => k.id);
  const views: View<Prisma.ContractWhereInput>[] = [{ key: "writing", label: "Being written", where: s("DRAFT") }, { key: "supplier", label: "With the supplier", where: s("NEGOTIATION") }, { key: "approve", label: "In approval", where: s("PENDING_APPROVAL") }, { key: "sign", label: "Out for signature", where: s("PENDING_SIGNATURE") }, { key: "live", label: "In force", where: s("ACTIVE") }, { key: "ending", label: "Ending soon", where: { ...s("ACTIVE"), id: { in: soon } }, order: { endDate: "asc" } }, { key: "over", label: "Over", where: s("EXPIRED", "TERMINATED", "CANCELLED") }];
  const by = a.record?.kind === "supplier" ? { supplierId: a.record.id } : {};
  const { f, view } = await within(pick(views, a.view), a.words, view => narrow(a.words, ["title", "contractNumber", "supplier.name"], n => prisma.contract.count({ where: { AND: [base, n, view?.where ?? {}, by] } })));
  const where: Prisma.ContractWhereInput = { AND: [base, f ?? {}, view?.where ?? {}, by] };
  const [n, rows, counts] = await Promise.all([
    prisma.contract.count({ where }), prisma.contract.findMany({ where, orderBy: (view?.order ?? { updatedAt: "desc" }) as never, take: SHOWN, include: { supplier: { select: { name: true, status: true } }, owner: { select: { name: true } }, signatories: { select: { party: true, name: true, status: true } }, versions: { orderBy: { versionNumber: "desc" }, select: { source: true, createdByName: true } } } }), Promise.all(views.map(v => prisma.contract.count({ where: { AND: [base, v.where] } }))),
  ]);
  const one = await only(c, "contract", n, rows[0], !!f);
  if (one) return one;
  const total = counts.reduce((x, y, i) => x + (views[i].key === "ending" ? 0 : y), 0), say: Record<string, [string, string]> = { writing: ["contract is being written", "contracts are being written"], supplier: ["contract is with the supplier", "contracts are with the supplier"], approve: ["contract is waiting for approval", "contracts are waiting for approval"], sign: ["contract is out for signature", "contracts are out for signature"], live: ["contract is in force", "contracts are in force"], ending: ["contract ends soon or can soon be renewed", "contracts end soon or can soon be renewed"], over: ["contract has ended or was cancelled", "contracts have ended or were cancelled"] };
  const text = f || a.record ? (n ? `I found ${some(n, "contract")}${f ? ` for ${quoted(a.words)}` : " with them"}.` : "There are no contracts with them.") : view ? (n ? `${n} ${say[view.key][n === 1 ? 0 : 1]}.` : view.key === "ending" ? "No contract ends soon." : `No ${say[view.key][1]}.`)
    : !total ? (c.buyer ? "There are no contracts yet." : "No contract is waiting for you, and you haven't approved any.") : c.buyer ? `${some(counts[4], "contract")} ${counts[4] === 1 ? "is" : "are"} in force${counts[5] ? `, and ${counts[5]} ${counts[5] === 1 ? "ends" : "end"} soon` : ""}. ${counts[2] + counts[3] ? `${counts[2]} ${counts[2] === 1 ? "is" : "are"} waiting for approval and ${counts[3]} ${counts[3] === 1 ? "is" : "are"} out for signature.` : "None are waiting for approval or a signature."}` : `${some(total, "contract")} you decide on, or have decided:`;
  return {
    text: `${a.words.length && !f ? missed(a.words, "everything you can open") : ""}${text}`, counts: view || f || a.record || !c.buyer || !total ? undefined : views.map((v, i) => ({ label: v.label, n: counts[i], href: url("/contracts", v.key) })),
    items: rows.map(k => { const e = ending(k, c.now); return { label: k.title, href: `/contracts/${k.id}`, detail: [k.supplier?.name, contractHeadline(k, c.now), e?.soon ? `${e.noticePassed ? "Notice was due" : "Give notice by"} ${day(e.noticeBy)}` : ""].filter(Boolean).join(". "), value: k.value != null ? money(Number(k.value), k.currency) : undefined, status: e?.soon ? { label: "Ending soon", tone: "waiting" } : CONTRACT_STATUS[k.status] }; }),
    links: c.buyer && !f && !a.record ? more(n, "contracts", url("/contracts", view?.key)) : [], next: c.buyer ? [view?.key === "ending" ? "What happens when a contract ends?" : "Which contracts end soon?", "How do I write a contract?", "How do I get a contract signed?"] : ["What's waiting for me?"], about: { area: "contracts" },
  };
}

// ─── Suppliers ───────────────────────────────────────────────────────────────

const FINISHED: Prisma.SupplierWhereInput = { OR: [{ portalSubmittedAt: { not: null } }, { onboardingStage: { in: ["COMPLIANCE_REVIEW", "PROCUREMENT_APPROVAL"] } }] };
const NOT_SHOWN = "Risk ratings are only shown to Procurement, approvers and whoever asked for the supplier.";

export async function suppliers(c: Ctx, a: Ask): Promise<Found> {
  const onboarding = has(c, "SUPPLIER_RISK"), rated = onboarding && c.me.role !== "REQUESTOR", base = { organizationId: c.org.id }, pending = { status: "PENDING_APPROVAL" as const };
  if (a.area === "risk" && !rated) return { text: `${NOT_SHOWN} Name one you asked for, and I can tell you about it.`, links: [{ label: "Suppliers", href: "/suppliers" }], next: ["How is a supplier's risk worked out?"], about: { area: "risk" } };
  const views: View<Prisma.SupplierWhereInput>[] = [
    ...(onboarding ? [{ key: "review", label: "To review", where: { ...pending, ...FINISHED }, order: { createdAt: "asc" } }, { key: "onboarding", label: "Onboarding", where: { ...pending, NOT: FINISHED }, order: { createdAt: "asc" } }] : [{ key: "review", label: "To approve", where: pending, order: { createdAt: "asc" } }]),
    { key: "approved", label: "Approved", where: { status: "ACTIVE" } }, ...(rated ? [{ key: "risk", label: "High risk", where: { status: { in: ["ACTIVE" as const, "PENDING_APPROVAL" as const] }, riskLevel: { in: ["HIGH", "CRITICAL"] } }, order: { riskScore: { sort: "desc", nulls: "last" } } }] : []),
    { key: "stopped", label: "Not in use", where: { status: { in: ["BLOCKED", "INACTIVE"] } } },
  ];
  // "Not approved yet" covers those still filling things in and those ready for a decision.
  const wanted = a.area === "risk" ? "risk" : a.view ?? (a.area === "onboarding" ? "onboarding" : undefined), all: View<Prisma.SupplierWhereInput>[] = [...views.filter(v => v.key !== "onboarding"), { key: "onboarding", label: "", where: pending, order: [{ portalSubmittedAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] }, { key: "preferred", label: "", where: { status: "ACTIVE", preferred: true } }];
  const { f, view } = await within(pick(all, wanted), a.words, view => narrow(a.words, ["name", "code", "category", "city", "country"], n => prisma.supplier.count({ where: { AND: [base, n, view?.where ?? {}] } }))), where: Prisma.SupplierWhereInput = { AND: [base, f ?? {}, view?.where ?? {}] };
  const [n, rows, counts] = await Promise.all([
    prisma.supplier.count({ where }), prisma.supplier.findMany({ where, orderBy: (view?.order ?? [{ preferred: "desc" }, { name: "asc" }]) as never, take: SHOWN, select: { id: true, name: true, category: true, status: true, preferred: true, riskLevel: true, contactEmail: true, portalSubmittedAt: true, portalInvitedAt: true, createdAt: true } }), Promise.all(views.map(v => prisma.supplier.count({ where: { AND: [base, v.where] } }))),
  ]);
  if (n === 1 && f) { const one = await describeRecord(c, "supplier", { id: rows[0].id }, a.area ?? undefined); if (one) return one; }
  const num = (k: string) => counts[views.findIndex(v => v.key === k)] ?? 0, wait = num("review") + num("onboarding"), total = num("approved") + num("stopped") + wait;
  const say: Record<string, [string, string]> = { review: ["supplier is ready for a decision", "suppliers are ready for a decision"], onboarding: ["supplier isn't approved yet", "suppliers aren't approved yet"], approved: ["supplier is approved", "suppliers are approved"], risk: ["supplier is rated high or critical risk", "suppliers are rated high or critical risk"], stopped: ["supplier is blocked or no longer used", "suppliers are blocked or no longer used"], preferred: ["supplier is preferred", "suppliers are preferred"] };
  const where2 = (s: (typeof rows)[number]) => s.status !== "PENDING_APPROVAL" ? "" : !onboarding ? "Waiting for a decision" : s.portalSubmittedAt ? "They've finished, so they're ready for a decision" : s.portalInvitedAt ? `Filling in their details since ${day(s.portalInvitedAt)}` : s.contactEmail ? "Not invited yet" : "No email address yet";
  const text = f ? `I found ${some(n, "supplier")} for ${quoted(a.words)}.` : view ? (n ? `${n} ${say[view.key][n === 1 ? 0 : 1]}${view.key === "onboarding" && onboarding && num("review") ? `, and ${num("review")} of them ${num("review") === 1 ? "is" : "are"} ready for a decision` : ""}.` : ({ onboarding: "Every supplier has been dealt with. None are waiting to be approved.", review: "No supplier is waiting for a decision.", risk: "No supplier is rated high risk.", preferred: "No supplier is marked as preferred.", stopped: "No supplier is blocked or retired.", approved: "No supplier is approved yet." } as Record<string, string>)[view.key])
    : total ? `There ${total === 1 ? "is" : "are"} ${some(total, "supplier")}. ${num("approved")} ${num("approved") === 1 ? "is" : "are"} approved${wait ? `, and ${wait} ${wait === 1 ? "is" : "are"} still being set up` : ""}.` : "There are no suppliers yet.";
  return {
    text: `${a.words.length && !f ? missed(a.words, "everyone") : ""}${text}`, counts: view || f || !total ? undefined : views.map((v, i) => ({ label: v.label, n: counts[i], href: url("/suppliers", v.key) })),
    items: rows.map(s => ({ label: s.name, href: `/suppliers/${s.id}`, detail: [s.category, where2(s), s.preferred && view?.key !== "preferred" ? "Preferred" : ""].filter(Boolean).join(". ") || undefined, status: view?.key === "risk" && s.riskLevel ? RISK_WORDS[s.riskLevel] : SUPPLIER_STATUS[s.status] })),
    links: [...(f ? [] : more(n, "suppliers", url("/suppliers", view && view.key !== "preferred" ? view.key : undefined))), ...(total ? [] : [{ label: c.buyer ? "Add a supplier" : "Ask for a supplier", href: "/suppliers/new" }])],
    next: [view?.key === "onboarding" ? "How does supplier onboarding work?" : "Which suppliers aren't approved yet?", c.buyer ? "How do I add a supplier?" : "How do I ask for a new supplier?", ...(rated && view?.key !== "risk" ? ["Which suppliers are high risk?"] : [])].filter(q => onboarding || !/onboarding/.test(q)), about: { area: a.area === "risk" || a.area === "onboarding" ? a.area : "suppliers" },
  };
}

/** What third-party risk needs someone to do, in the order its own page gives. */
export async function assessments(c: Ctx): Promise<Found> {
  const { currency } = await showIn(c.org.id), rows = await riskRegister(c.org.id, currency), todo = toDo(rows, currency), n = (k: string) => rows.filter(r => r.stands.key === k).length, done = rows.filter(r => r.last).length, problems = rows.reduce((x, r) => x + r.problems, 0), tab = (t: string) => `/risk?tab=${t}`;
  return {
    text: rows.length === 0 ? "There are no suppliers to assess yet." : `${done} of ${some(rows.length, "supplier")} ${done === 1 ? "has" : "have"} been assessed. ${todo.length ? "This needs someone:" : "Nothing needs anyone right now."}`,
    counts: rows.length ? [{ label: "To review", n: n("answered"), href: tab("assessments") }, { label: "With suppliers", n: n("sent") + n("late"), href: tab("assessments") }, { label: "Problems open", n: problems, href: tab("problems") }] : undefined,
    items: todo.slice(0, SHOWN).map(t => ({ label: t.name, href: t.href, detail: t.why, status: { label: t.do, tone: t.bad ? "bad" as const : "waiting" as const } })),
    links: [{ label: "Third-party risk", href: "/risk" }], next: ["How do I assess a supplier?", "What is exposure?", "Which suppliers are high risk?"], about: { area: "tprm" },
  };
}

/** Certificates and papers that need someone: refused, run out, running out, or not looked at yet. */
export async function documents(c: Ctx): Promise<Found> {
  if (c.me.role === "REQUESTOR") return { text: "Suppliers' documents are only shown to Procurement, approvers and whoever asked for the supplier. Name one you asked for, and I can say what they still need to send.", links: [], next: ["How does supplier onboarding work?"], about: { area: "onboarding" } };
  const soon = new Date(c.now.getTime() + 60 * DAY), rows = await prisma.supplierDocument.findMany({ where: { supplier: { organizationId: c.org.id, status: { in: ["ACTIVE", "PENDING_APPROVAL"] } }, OR: [{ status: { in: ["REJECTED", "EXPIRED", "PENDING"] } }, { expiryDate: { lt: soon } }] }, orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }], take: 100, select: { id: true, type: true, name: true, status: true, expiryDate: true, supplier: { select: { id: true, name: true } } } });
  const state = (d: (typeof rows)[number]) => (d.status !== "REJECTED" && d.expiryDate && d.expiryDate < c.now ? "EXPIRED" : d.status), n = (s: string) => rows.filter(d => state(d) === s).length, out = rows.filter(d => state(d) === "VERIFIED").length;
  return {
    text: rows.length ? `${upper(list([n("PENDING") ? `${some(n("PENDING"), "document")} to check` : "", n("EXPIRED") ? `${n("EXPIRED")} expired` : "", out ? `${out} running out within 60 days` : "", n("REJECTED") ? `${n("REJECTED")} rejected and not replaced` : ""].filter(Boolean)))}.` : "Every document on file has been checked, and none run out in the next 60 days.",
    items: rows.slice(0, SHOWN).map(d => ({ label: `${DOC_TYPE_LABELS[d.type] ?? d.name}, ${d.supplier.name}`, href: `/suppliers/${d.supplier.id}`, detail: d.expiryDate ? `${d.expiryDate < c.now ? "Ran out" : "Runs out"} ${day(d.expiryDate)}` : undefined, status: DOC_STATUS[state(d)] })),
    links: [], note: rows.length > SHOWN ? `And ${rows.length - SHOWN} more.` : undefined, next: ["How do I add a supplier's document?", "Which suppliers aren't approved yet?"], about: { area: "onboarding" },
  };
}

// ─── Catalogs ────────────────────────────────────────────────────────────────

export async function catalogs(c: Ctx, a: Ask, text: string): Promise<Found> {
  const stock: Prisma.CatalogItemWhereInput = { active: true, catalog: { organizationId: c.org.id, status: "ACTIVE", type: "HOSTED" }, ...ORDERABLE };
  const f = await narrow(a.words, ["name", "description", "sku", "category", "supplier.name", "catalog.name"], n => prisma.catalogItem.count({ where: { AND: [stock, n] } }));
  const [all, items, n, total] = await Promise.all([
    prisma.catalog.findMany({ where: { organizationId: c.org.id, status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, type: true, description: true, ...SOURCE, _count: { select: { items: { where: { active: true } } } } } }),
    f ? prisma.catalogItem.findMany({ where: { AND: [stock, f] }, orderBy: { unitPrice: "asc" }, take: SHOWN, select: { id: true, name: true, sku: true, unitPrice: true, currency: true, unit: true, leadDays: true, supplier: { select: { name: true } }, site: { select: { name: true } }, catalog: { select: { supplier: { select: { name: true } } } } } }) : [],
    f ? prisma.catalogItem.count({ where: { AND: [stock, f] } }) : 0, prisma.catalogItem.count({ where: stock }),
  ]);
  const open = { label: "Open catalogs", href: "/catalogs" }, want = { label: a.words.length ? `Ask to buy ${quoted(a.words)}` : "New request", href: a.words.length ? `/intake?say=${encodeURIComponent(a.words.join(" "))}` : "/intake" }, about = { area: "catalogs" as const };
  if (f) return {
    text: n === 1 ? `${items[0].name} costs ${money(Number(items[0].unitPrice), items[0].currency)}${items[0].unit && !/^(each|ea|unit|piece)s?$/i.test(items[0].unit) ? ` per ${items[0].unit}` : ""}.` : `${some(n, "item")} in the catalogs ${n === 1 ? "matches" : "match"} ${quoted(a.words)}, cheapest first.`,
    items: items.map(i => ({ label: i.name, detail: [i.supplier ? withSite(i.supplier.name, i.site) : i.catalog.supplier?.name, i.leadDays != null ? `${some(i.leadDays, "day")} to deliver` : "", i.sku].filter(Boolean).join(", "), value: money(Number(i.unitPrice), i.currency) })), links: [want, open], next: ["How do I order from a catalog?"], about,
  };
  const shops = all.filter(x => x.type === "PUNCHOUT" && !notNow(x));
  if (all.length === 0) return { text: `${a.words.length ? `Nothing in the catalogs matches ${quoted(a.words)}. ` : ""}There are no catalogs yet. You can still ask for anything in a new request.`, links: [want, ...(c.me.role === "ADMIN" ? [{ label: "Catalog settings", href: "/settings?tab=catalogs" }] : [])], next: c.me.role === "ADMIN" ? ["How do I add a catalog or an item?"] : ["How do I raise a request?"], about };
  return {
    text: a.words.length ? `Nothing in the catalogs matches ${quoted(a.words)}. You can still ask for it, and a supplier will be found.` : `${some(all.length, "catalog")} with ${some(total, "item")} you can order at agreed prices${shops.length ? `. ${shops.length} ${shops.length === 1 ? "opens the supplier's own shop" : "open the supplier's own shop"}` : ""}.`,
    items: /\bsettings?\b/i.test(text) || !a.words.length ? all.slice(0, 8).map(x => ({ label: x.name, detail: [x.supplier && withSite(x.supplier.name, x.site), x.type === "PUNCHOUT" ? notNow(x) ?? "Supplier's own shop" : some(x._count.items, "item"), x.description].filter(Boolean).join(". ") })) : undefined,
    links: a.words.length ? [want, open] : [open, ...(c.me.role === "ADMIN" ? [{ label: "Catalog settings", href: "/settings?tab=catalogs" }] : [])], next: ["How do I order from a catalog?", ...(shops.length ? ["What is a punchout catalog?"] : []), ...(c.me.role === "ADMIN" ? ["How do I add a catalog or an item?"] : [])], about,
  };
}

// ─── Money, and today ────────────────────────────────────────────────────────

export async function spending(c: Ctx, a: Ask, text: string): Promise<Found> {
  const y = c.now.getFullYear(), m = c.now.getMonth(), p = a.period, span = p && range(p, c.now), from = span?.gte ?? periodStart(12, c.now), to = span && span.lt < c.now ? span.lt : c.now;
  // The same limits as the home page: the buying team sees everything ordered, anyone else what was ordered for them.
  const own: Prisma.PurchaseOrderWhereInput = c.buyer ? {} : { OR: [{ createdById: c.me.id }, { requisition: { requestorId: c.me.id } }] }, by = a.record?.kind === "supplier" ? { supplierId: a.record.id } : {};
  const base: Prisma.PurchaseOrderWhereInput = { AND: [{ organizationId: c.org.id, status: { notIn: ["DRAFT", "CANCELLED"] } }, own, by] };
  const f = await narrow(a.words, ["supplier.name", "requisition.category", "supplier.category", "requisition.department", "requisition.costCenter"], n => prisma.purchaseOrder.count({ where: { AND: [base, n] } }));
  const all = await prisma.purchaseOrder.findMany({ where: { AND: [base, f ?? {}, { createdAt: { gte: new Date(Math.min(from.getTime(), new Date(y, m - 1, 1).getTime())), lte: c.now } }] }, select: { totalAmount: true, currency: true, createdAt: true, supplier: { select: { id: true, name: true, category: true } }, requisition: { select: { category: true, department: true } } } });
  const { currency: cur, rates } = await showIn(c.org.id);
  const sure = all.map(r => ({ ...r, amount: convert(Number(r.totalAmount), r.currency, cur, rates), at: r.createdAt })), rows = sure.flatMap(r => (r.amount === null ? [] : [{ ...r, amount: r.amount }])), inside = rows.filter(r => r.at >= from && r.at <= to && (to === c.now || r.at < to)), total = inside.reduce((s, r) => s + r.amount, 0), others = sure.filter(r => r.amount === null && r.createdAt >= from && (to === c.now || r.createdAt < to));
  const when = p ? WHEN[p] : "in the last 12 months", who = f ? ` for ${quoted(a.words)}` : by.supplierId ? ` from ${rows[0]?.supplier?.name ?? "them"}` : "", month = monthToDate(rows, c.now), t = text.toLowerCase(), groups = [
    { key: "supplier", name: (r: (typeof inside)[number]) => r.supplier?.name ?? "No supplier yet", href: (r: (typeof inside)[number]) => (r.supplier ? `/suppliers/${r.supplier.id}` : undefined) }, { key: "category", name: (r: (typeof inside)[number]) => r.requisition?.category || r.supplier?.category || "No category" }, { key: "department", name: (r: (typeof inside)[number]) => r.requisition?.department || "No department" },
  ];
  const main = /\bdepartments?\b/.test(t) ? groups[2] : /\bcategor/.test(t) ? groups[1] : groups[0], second = main === groups[1] ? groups[0] : groups[1], split = (g: (typeof groups)[number]) => shares(inside.map(r => ({ name: g.name(r), amount: r.amount, href: g.href?.(r) })), 5), compare = month.change !== null && (!p || p === "month") ? ` ${p === "month" ? "That's" : `${money(month.value, cur)} of it was this month,`} ${month.change === 0 ? "the same as" : `${Math.abs(month.change)}% ${month.change > 0 ? "more" : "less"} than`} by this day last month.` : "";
  return {
    text: `${a.words.length && !f ? `I found nothing ordered for ${quoted(a.words)}, so this is everything. ` : ""}${total > 0 ? `${c.buyer ? "Orders" : "Your orders"} worth ${money(total, cur)} were placed ${when}${who}, ${some(inside.length, "order")} in all.${compare}` : `Nothing was ordered ${when}${who}.`}`,
    items: by.supplierId ? undefined : split(main).map(s => ({ label: s.name, href: s.href, value: `${money(s.value, cur)}, ${Math.round(s.pct)}%` })), facts: total > 0 ? split(second).slice(0, 4).map(s => [s.name, `${money(s.value, cur)}, ${Math.round(s.pct)}%`] as [string, string]) : undefined,
    note: others.length ? `${some(others.length, "order")} in other currencies, worth ${sums(others.map(o => ({ currency: o.currency, amount: o.totalAmount })))}, ${others.length === 1 ? "is" : "are"} not included.` : inside.some(r => r.currency !== cur) ? ratesNote(cur, rates) : c.buyer ? undefined : "This covers what was ordered for you. Procurement sees the whole workspace.",
    links: [c.buyer ? { label: "Open Analytics", href: "/analytics" } : { label: "Open Home", href: "/home" }], next: [main === groups[1] ? "Who are our top suppliers?" : "What did we spend by category?", p === "last-month" ? "How much have we spent this year?" : "How much did we spend last month?", ...(c.buyer ? ["How much budget is left?"] : [])], about: { area: "spending", ...(by.supplierId && a.record && { record: a.record }) },
  };
}

export async function today(c: Ctx): Promise<Found> {
  const t = await getToday({ id: c.me.id, role: c.me.role, organizationId: c.org.id }, c.who.modules as LicenseModule[], 6, c.now), n = t.needs.length, f = t.figures;
  return {
    text: n ? `${some(n, "thing")} ${n === 1 ? "needs" : "need"} you: ${needsLine(t.needs.map(x => x.action))}.` : "Nothing needs you right now.",
    items: t.needs.slice(0, 6).map(x => ({ label: x.title, href: x.href, detail: `${x.detail}, ${ago(x.since, c.now)}`, value: x.amount && x.currency ? money(x.amount, x.currency) : undefined, status: { label: x.action, tone: "waiting" } })),
    facts: [["Waiting for approval", `${f.waiting.count}, worth ${money(f.waiting.value, t.currency)}`], ["Ordered this month", money(f.ordered.value, t.currency)], ["On its way", `${f.arriving.count}, worth ${money(f.arriving.value, t.currency)}${f.arriving.late ? `. ${f.arriving.late} late` : ""}`], ...(f.toPay ? [["Invoices to pay", `${f.toPay.count}, worth ${money(f.toPay.value, t.currency)}${f.toPay.overdue ? `. ${f.toPay.overdue} overdue` : ""}`] as [string, string]] : [])],
    note: [...t.facts.slice(0, 2).map(x => (/[.!?]$/.test(x.text) ? x.text : `${x.text}.`)), n > 6 ? `And ${n - 6} more on Home.` : ""].filter(Boolean).join(" ") || undefined,
    links: [{ label: "Open Home", href: "/home" }], next: ["What's waiting for my approval?", c.buyer ? "Which orders are late?" : "Where are my requests?", "How much have we spent this month?"], about: { area: "today" },
  };
}
