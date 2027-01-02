import { Prisma } from "@prisma/client";
import { wake } from "@/lib/agents/events";
import { branchesOf } from "@/lib/approval-branches";
import { approvalRows, currentManager, statusAt } from "@/lib/approval-matrix";
import { notifyCurrentApprovers } from "@/lib/approval-notify";
import { logAudit } from "@/lib/audit";
import { FIRST, firstOf, SETTING_UP, type First, type PlannedStep } from "@/lib/before-approval";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { hasModule } from "@/lib/licensing";
import { LINE_ORDER } from "@/lib/lines";
import { planRequisition, startSourcing } from "@/lib/orchestrator";
import { FLAGGED, keptOn, needsQuote, PART_QUOTED, partQuoted, SERVICES_ONLY, WAIVED, type Flagged } from "@/lib/part-quotes";
import { prisma } from "@/lib/prisma";
import { boughtAs, type Award } from "@/lib/request-amount";
import { awardsFor } from "@/lib/request-awards";
import { dropUnsentOrders } from "@/lib/direct-order-drop";
import { isDirect } from "@/lib/order-approval";
import { closeQuotes } from "@/lib/request-quotes";
import { tellRequester } from "@/lib/requester-notify";
import { routeApproved } from "@/lib/requisition-approval";
import { STAGE } from "@/lib/requisition-journey";
import { putBack } from "@/lib/requisition-withdraw";
import { askedFor, peopleHere } from "@/lib/step-people";
import { timeKey } from "@/lib/step-times";

// What happens between submitting a request and asking anyone to approve it. Quotes come in, Procurement picks one, whoever
// it's bought from is approved as a supplier, and only then do approvers get it, with the real supplier and the real price.

const cents = (n: number) => Math.round(n * 100) / 100;
const listed = (n: string[]) => (n.length < 2 ? n[0] ?? "" : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);

/** What's kept on a request that has something to settle first. */
export async function settleFirst(o: { organizationId: string; rows: ReturnType<typeof approvalRows>; choice: string[]; requester: { id: string; name: string } }): Promise<Prisma.InputJsonObject> {
  const here = await peopleHere(o.organizationId), ids = o.rows.flatMap(r => (r.approverId ? [r.approverId] : []));
  const names = new Map((ids.length ? await prisma.user.findMany({ where: { organizationId: o.organizationId, id: { in: ids } }, select: { id: true, name: true } }) : []).map(u => [u.id, u.name] as const));
  const planned: PlannedStep[] = branchesOf(o.rows).map(g => {
    const who = [...new Set(g.map(x => askedFor(x, here, o.requester, x.approverId ? names.get(x.approverId) : undefined).who))];
    return { title: g[0].stepLabel || STAGE[g[0].stepType] || "Approval", who: who.length < 2 ? who[0] ?? "an approver" : `${who.slice(0, -1).join(", ")} ${g[0].approverMode === "ALL" ? "and" : "or"} ${who[who.length - 1]}`, seq: g[0].sequence, kind: timeKey(g[0]) };
  });
  return { [FIRST]: { state: "waiting", planned, choice: o.choice } satisfies First };
}

const WITH = {
  organization: { select: { id: true, name: true, licensedModules: true, licenseExpiresAt: true } }, requestor: { select: { id: true, name: true, email: true, role: true, managerId: true } },
  lineItems: { orderBy: LINE_ORDER, include: { supplier: { select: { id: true, name: true, status: true } } } },
} satisfies Prisma.RequisitionInclude;
type Waiting = Prisma.RequisitionGetPayload<{ include: typeof WITH }>;

export type Moved = { /** It has gone to its approvers, or straight on when nobody needs to approve it. */ moved: boolean; /** Nobody had to approve it. */ approved?: boolean; /** What it's still waiting for. */ waits?: "quotes" | "supplier"; suppliers?: string[]; /** It went back to whoever asked, because a supplier they chose was turned down. */ back?: boolean };

/**
 * Sends a request to its approvers, if everything that comes first is settled. Safe to call at any time and more than once:
 * it looks at how things stand now, and only one call can move it.
 */
export async function moveOn(o: { requisitionId: string; organizationId: string; origin?: string; reason?: string }, tries = 0): Promise<Moved> {
  const r = await prisma.requisition.findFirst({ where: { id: o.requisitionId, organizationId: o.organizationId, ...SETTING_UP }, include: WITH });
  if (!r) return { moved: false };
  const first = firstOf(r.customFieldAnswers)!, part = partQuoted(r.customFieldAnswers) !== null;

  let calledOff = false, award: Award | null = null;
  if (r.requireSourcing) {
    const event = r.sourcingEventId ? await prisma.sourcingEvent.findFirst({ where: { id: r.sourcingEventId, organizationId: o.organizationId }, select: { id: true, status: true, awardedInviteId: true, invites: { select: { id: true, name: true, supplier: { select: { status: true } } } } } }) : null;
    // Without the module nobody can ask for quotes, so there's nothing to wait for.
    if (event?.status === "CANCELLED" || (!event && !hasModule(r.organization, "SOURCING"))) calledOff = true;
    else if (event?.status === "AWARDED") {
      const won = event.invites.find(i => i.id === event.awardedInviteId), stands = won?.supplier?.status;
      if (stands === "BLOCKED" || stands === "INACTIVE") { await chooseAgain(r, event.id, won!.name, o.origin); return { moved: false, waits: "quotes" }; }
      if (stands !== "ACTIVE") return { moved: false, waits: "supplier", suppliers: [won?.name ?? "the supplier"] };
      award = (await awardsFor(o.organizationId, [{ ...r, purchaseOrders: [] }])).get(r.id) ?? null;
      if (!award) return { moved: false, waits: "quotes" };
    } else return { moved: false, waits: "quotes" };
  }

  // What the quote settles is its winner's. Everything else is bought from whoever was named for it.
  const quoted = award ? (part ? r.lineItems.filter(needsQuote) : r.lineItems) : [], others = r.lineItems.filter(l => !quoted.includes(l));
  const refused = others.find(l => l.supplier?.status === "BLOCKED" || l.supplier?.status === "INACTIVE")?.supplier;
  if (refused) { await giveBack(r, refused.name, o.reason, o.origin); return { moved: false, back: true }; }
  const pending = [...new Set(others.flatMap(l => (l.supplier?.status === "PENDING_APPROVAL" ? [l.supplier.name] : [])))];
  if (pending.length) return { moved: false, waits: "supplier", suppliers: pending };

  // The quote's own figures, item by item when it's clear which is which. The total is always the quote's.
  const sold = award ? boughtAs(quoted, award.lines) : [], clear = !!award && quoted.length === award.lines.length && sold.every(Boolean);
  const lines = r.lineItems.map(l => {
    const b = quoted.includes(l) ? sold[quoted.indexOf(l)] : null;
    if (!award || !quoted.includes(l)) return { id: l.id, l, supplierId: l.supplierId, total: Number(l.lineTotal), tax: Number(l.taxAmount ?? 0), price: null };
    return { id: l.id, l, supplierId: award.supplierId!, total: clear ? Number(b!.lineTotal) : Number(l.lineTotal), tax: clear ? 0 : Number(l.taxAmount ?? 0), price: clear ? { unitPrice: Number(b!.unitPrice), quantity: Number(b!.quantity), lineTotal: Number(b!.lineTotal), taxAmount: 0 } : null };
  });
  const rest = others.reduce((n, l) => n + Number(l.lineTotal) + Number(l.taxAmount ?? 0), 0), restTax = others.reduce((n, l) => n + Number(l.taxAmount ?? 0), 0);
  const total = award ? cents(rest + award.amount) : Number(r.totalAmount), tax = award ? cents(restTax) : Number(r.taxAmount), currency = award && !others.length ? award.currency : r.currency;

  // Who approves is worked out again, now that what it costs and who it's from are known.
  const plan = await planRequisition({
    organizationId: o.organizationId, requisitionId: r.id, requestorId: r.requestorId, amount: total, currency, category: r.category, department: r.department, costCenter: r.costCenter, priority: r.priority,
    costCenters: r.lineItems.map(l => l.costCenter), kinds: [...new Set(r.lineItems.map(l => l.itemType))], services: lines.reduce((n, x) => n + (x.l.itemType === "SERVICES" ? x.total + x.tax : 0), 0),
    booked: [{ chartId: r.chartOfAccountId, codes: r.glCoding }, ...r.lineItems.map(l => ({ chartId: l.glCoaId, codes: l.glCoding }))],
    supplierIds: [...new Set(lines.flatMap(x => (x.supplierId ? [x.supplierId] : [])))], unpriced: award ? others.some(l => Number(l.lineTotal) <= 0) : lines.some(x => x.total <= 0), unsourced: lines.some(x => !x.supplierId),
    choice: first.choice,
    // Everyone was told people would approve this, so it isn't waved through because the quote came in low.
    exception: first.planned.length > 0,
  });
  const { decision } = plan, steps = decision.steps, messages = [...decision.flags.map(f => f.message)];
  // Too late to refuse it, now that suppliers have quoted. Whoever decides is told, and an Admin is always one of them.
  if (decision.blocked) {
    messages.unshift(`${award ? "Now that the price is known" : "Looked at again before approval"}: ${decision.blocked}`);
    if (!steps.some(s => s.stepType === "FINANCE")) steps.push({ stepType: "FINANCE", stepLabel: "Outside your limits", sequence: Math.max(0, ...steps.map(s => s.sequence)) + 1, assignedUserId: null, approverUserIds: [], approverMode: "ANY" });
  }
  const rows = approvalRows(steps, await currentManager(r.requestor.managerId), r.requestorId);

  const { [FIRST]: _first, [FLAGGED]: before, [PART_QUOTED]: _part, [SERVICES_ONLY]: services, ...kept } = (r.customFieldAnswers ?? {}) as Record<string, Prisma.InputJsonValue>;
  const said = before as Flagged | undefined, own = said ? said.own : r.policyException, note = said ? said.said : r.policyExceptionNote;
  const requireContract = !kept[WAIVED] && (r.requireContract || decision.requireContract), onlyServices = requireContract && (r.requireContract ? services === true : !!keptOn(plan, [])[SERVICES_ONLY]);
  const done: First = { ...first, state: "done", opened: new Date().toISOString(), ...(award && { quoted: quoted.map(l => l.id), asked: Number(r.totalAmount), askedIn: r.currency }), ...(calledOff && { calledOff }) };
  const answers = { ...kept, [FIRST]: done, ...(award && part && { [PART_QUOTED]: award.amount }), ...(onlyServices && { [SERVICES_ONLY]: true }), ...(messages.length && { [FLAGGED]: { own, said: note } }) } as Prisma.InputJsonObject;

  const outcome = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Requisition" WHERE id = ${r.id} FOR UPDATE`;
    const now = await tx.requisition.findFirst({ where: { id: r.id, ...SETTING_UP }, select: { updatedAt: true } });
    if (!now) return "gone" as const;
    if (now.updatedAt.getTime() !== r.updatedAt.getTime()) return "changed" as const;
    // Which of their sites it comes from is settled on the order, from whoever sent the quote.
    for (const x of lines) if (quoted.includes(x.l)) await tx.requisitionLineItem.update({ where: { id: x.id }, data: { supplierId: x.supplierId, ...(x.supplierId !== x.l.supplierId && { siteId: null }), ...x.price } });
    await tx.requisition.update({ where: { id: r.id }, data: {
      status: statusAt(steps), totalAmount: total, taxAmount: tax, currency, requireContract, customFieldAnswers: answers, ...(calledOff && { requireSourcing: false }),
      policyException: own || messages.length > 0, policyExceptionNote: [note, ...messages].filter(Boolean).join(" ") || null,
      approvalSteps: { create: rows },
    } });
    if (plan.watchers.length) await tx.requisitionWatcher.createMany({ data: plan.watchers.map(w => ({ ...w, requisitionId: r.id })), skipDuplicates: true });
    return "moved" as const;
  });
  if (outcome === "changed" && tries < 3) return moveOn(o, tries + 1);
  if (outcome !== "moved") return { moved: false };

  const from = award?.supplier ?? listed([...new Set(r.lineItems.flatMap(l => (l.supplier ? [l.supplier.name] : [])))]);
  if (steps.length > 0) {
    await logAudit({ organizationId: o.organizationId, userName: "Ocriwa", action: "UPDATED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: { toApprovers: true, supplier: from, total, ...(award && { asked: Number(r.totalAmount) }) } });
    wake(o.organizationId, "request-reviewer", { requisitionId: r.id });
    await notifyCurrentApprovers({ requisitionId: r.id, origin: o.origin }).catch(e => console.error("[ready] approvers not told:", e));
    await tellRequester(r, "ready", { supplier: from || undefined, amount: award ? { total, currency } : undefined }).catch(e => console.error("[ready] requester not told:", e));
    return { moved: true };
  }
  await logAudit({ organizationId: o.organizationId, userName: "Policy engine", action: "APPROVED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: { auto: true, reason: decision.notes[0] } });
  await routeApproved({ requisitionId: r.id, organizationId: o.organizationId, actor: r.requestor }).catch(e => console.error("[ready] routing failed:", e));
  return { moved: true, approved: true };
}

/** Whoever was chosen turned out not to be someone we can buy from, so Procurement picks another of the quotes. */
async function chooseAgain(r: Waiting, eventId: string, name: string, origin?: string) {
  const opened = await prisma.sourcingEvent.updateMany({ where: { id: eventId, status: "AWARDED", awardedPoId: null, awardedContractId: null }, data: { status: "EVALUATION", awardedInviteId: null, awardedAt: null, awardReason: null, evaluation: Prisma.DbNull } });
  if (opened.count === 0) return;
  const e = await prisma.sourcingEvent.findUniqueOrThrow({ where: { id: eventId }, select: { eventNumber: true, title: true, owner: { select: { name: true, email: true } } } });
  await logAudit({ organizationId: r.organizationId, userName: "Ocriwa", action: "UPDATED", entity: "SOURCING", entityId: eventId, entityLabel: `${e.eventNumber} ${e.title}`, details: { chooseAgain: name } });
  wake(r.organizationId, "bid-evaluator", { eventId });
  await sendEmail({ to: e.owner.email, subject: `Choose another quote: ${e.title}`, text: `Hello ${e.owner.name},\n\n${name} was chosen for "${r.title}" (${r.requisitionNumber}), but wasn't approved as a supplier. Pick another of the quotes, or cancel the request for quotes if none of them will do.\n\n${publicBaseUrl(origin)}/sourcing/${eventId}\n\n${r.organization.name}` }).catch(() => {});
}

/** A supplier they named was turned down. It's their draft again, so they can choose someone else. */
async function giveBack(r: Waiting, name: string, reason: string | undefined, origin?: string) {
  // An order Procurement wrote themselves has nothing to go back to, so it's turned down along with its request.
  if (isDirect(r.customFieldAnswers)) {
    const over = await prisma.requisition.updateMany({ where: { id: r.id, ...SETTING_UP }, data: { status: "REJECTED" } });
    if (over.count === 0) return;
    await dropUnsentOrders(r.id, `${name} wasn't approved as a supplier`);
    await logAudit({ organizationId: r.organizationId, userName: "Ocriwa", action: "REJECTED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: { comment: `${name} wasn't approved as a supplier` } });
    await sendEmail({ to: r.requestor.email, subject: `Order cancelled: ${r.title}`, text: `Hello ${r.requestor.name},\n\n${name} wasn't approved as a supplier, so the order you wrote for "${r.title}" was cancelled. Nothing was sent to them.${reason ? `\n\nReason: ${reason}` : ""}\n\n${publicBaseUrl(origin)}/requisitions/${r.id}\n\n${r.organization.name}` }).catch(() => {});
    return;
  }
  const back = await prisma.$transaction(tx => putBack(tx, r, SETTING_UP));
  if (!back) return;
  await closeQuotes({ organizationId: r.organizationId, eventId: r.sourcingEventId, orgName: r.organization.name });
  await logAudit({ organizationId: r.organizationId, userName: "Ocriwa", action: "UPDATED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: { supplierRefused: name } });
  await sendEmail({ to: r.requestor.email, subject: `Choose another supplier: ${r.title}`, text: `Hello ${r.requestor.name},\n\n${name} wasn't approved as a supplier, so "${r.title}" (${r.requisitionNumber}) is back with you.${reason ? `\n\nReason: ${reason}` : ""}\n\nIt's a draft again, with everything you entered still there. Choose someone else, or ask Procurement to find a supplier, and submit it again:\n${publicBaseUrl(origin)}/requisitions/${r.id}\n\n${r.organization.name}` }).catch(() => {});
}

/** A supplier has been approved or turned down. Every request that was waiting for that carries on. Says who has been told about it. */
export async function supplierDecided(o: { organizationId: string; supplierId: string; reason?: string; origin?: string }): Promise<{ told: string[] }> {
  const events = await prisma.sourcingEvent.findMany({ where: { organizationId: o.organizationId, status: "AWARDED", requisitionId: { not: null }, invites: { some: { supplierId: o.supplierId } } }, select: { id: true } });
  const waiting = await prisma.requisition.findMany({ where: { organizationId: o.organizationId, ...SETTING_UP, OR: [{ lineItems: { some: { supplierId: o.supplierId } } }, { sourcingEventId: { in: events.map(e => e.id) } }] }, select: { id: true, requestorId: true }, orderBy: { submittedAt: "asc" } });
  const told: string[] = [];
  for (const r of waiting) {
    const m = await moveOn({ ...o, requisitionId: r.id }).catch(e => { console.error("[ready] request not moved on:", e); return null; });
    if (m?.back) told.push(r.requestorId);
  }
  return { told };
}

/** Daily: anything that should have moved on by itself and didn't, such as quotes that were never asked for. */
export async function moveWaiting(organizationId?: string): Promise<{ waiting: number; moved: number }> {
  const waiting = await prisma.requisition.findMany({ where: { ...SETTING_UP, ...(organizationId && { organizationId }) }, select: { id: true, organizationId: true, requireSourcing: true, sourcingEventId: true }, orderBy: { submittedAt: "asc" }, take: 500 });
  let moved = 0;
  for (const r of waiting) {
    try {
      if (r.requireSourcing && !r.sourcingEventId) await startSourcing({ requisitionId: r.id, organizationId: r.organizationId });
      if ((await moveOn({ requisitionId: r.id, organizationId: r.organizationId })).moved) moved++;
    } catch (e) { console.error("[ready] request not moved on:", e); }
  }
  return { waiting: waiting.length, moved };
}
