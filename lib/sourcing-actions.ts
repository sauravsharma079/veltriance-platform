import { after } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { firstOf, settingUp } from "@/lib/before-approval";
import { CODED_REQUEST, codeFromRequest } from "@/lib/account-codes-server";
import { wake } from "@/lib/agents/events";
import { logAudit } from "@/lib/audit";
import { TRANSITIONS, closeOverdueEvents } from "@/lib/sourcing";
import { sendBidInvite, tellBidders, type BidInvite } from "@/lib/sourcing-invites";
import { MIN_AWARD_REASON } from "@/lib/sourcing-rules";
import { dueDate, firstStart, fromRequest, inOrder, partFrom } from "@/lib/lines";
import { withNumber } from "@/lib/numbering";
import { askAboutHigherOrder } from "@/lib/award-approval";
import { mayRelease } from "@/lib/intake/release";
import { approvalOf, WITH_APPROVAL } from "@/lib/order-approval";
import { sendPurchaseOrder } from "@/lib/po-send";
import { orderDetails, siteProblem } from "@/lib/supplier-sites";
import { settle, sitesOf } from "@/lib/supplier-sites-server";
import { partQuoted } from "@/lib/part-quotes";
import { registerNewVendor, vendorReadiness } from "@/lib/vendors";
import { type Held, tellRequester } from "@/lib/requester-notify";

// The business rules behind the sourcing lifecycle, kept out of the route files so they
// can be exercised directly (the routes just add auth, licence checks and HTTP).

export type Actor = { org: { id: string; name: string }; profile: { id: string; name: string } };
export type Result = { status: number; json: unknown };

/** Nothing is ordered or signed from a quote before the request behind it has been approved. */
async function notYet(organizationId: string, event: { id: string; requisitionId: string | null }): Promise<string | null> {
  const r = event.requisitionId ? await prisma.requisition.findFirst({ where: { id: event.requisitionId, organizationId }, select: { requisitionNumber: true, status: true, sourcingEventId: true } }) : null;
  if (!r) return null;
  if (r.status === "REJECTED" || r.status === "CANCELLED" || r.status === "DRAFT" || (r.sourcingEventId && r.sourcingEventId !== event.id)) return `${r.requisitionNumber} isn't going ahead with this quote any more, so there's nothing to order`;
  return r.status === "APPROVED" || r.status === "PO_CREATED" ? null : `${r.requisitionNumber} has to be approved first. The order is raised by itself as soon as it is`;
}

/** After the answer has gone out, or right away when nothing is being answered (a script or a test). */
function later(work: () => Promise<void>) { try { after(work); } catch { void work(); } }

export async function transitionEvent(opts: Actor & { id: string; action: "publish" | "close" | "award" | "cancel"; inviteId?: string; reason?: string; origin: string }): Promise<Result> {
  const { org, profile, id, action, inviteId, reason } = opts;

  const rule = TRANSITIONS[action];
  await closeOverdueEvents(org.id); // a passed deadline closes bidding now, not at tomorrow's cron

  const event = await prisma.sourcingEvent.findFirst({
    where: { id, organizationId: org.id },
    include: { items: { select: { id: true } }, invites: { include: { bid: { select: { totalAmount: true } }, supplier: { select: { name: true, status: true, onboardingStage: true } } } } },
  });
  if (!event) return { status: 404, json: { error: "Not found" } };
  if (!rule.from.includes(event.status)) return { status: 422, json: { error: `You can't ${action} an event that is ${event.status.toLowerCase()}` } };

  if (action === "publish") {
    if (event.items.length === 0) return { status: 422, json: { error: "Add at least one item to price" } };
    if (event.invites.length === 0) return { status: 422, json: { error: "Invite at least one supplier" } };
    if (!event.deadline || event.deadline.getTime() < Date.now() + 5 * 60_000) return { status: 422, json: { error: "Set a due date that is at least a few minutes from now" } };
  }

  let awardData: { awardedInviteId: string; awardedAt: Date; awardReason: string | null } | undefined;
  if (action === "award") {
    const chosen = event.invites.find(i => i.id === inviteId);
    if (!chosen?.bid) return { status: 422, json: { error: "Pick a supplier that submitted a bid" } };
    if (chosen.supplier?.status === "BLOCKED" || chosen.supplier?.status === "INACTIVE") return { status: 422, json: { error: `${chosen.supplier.name} isn't someone you can buy from, so choose another quote` } };
    const lowest = Math.min(...event.invites.filter(i => i.bid).map(i => Number(i.bid!.totalAmount)));
    // Awarding above the lowest price is legitimate (quality, risk, lead time) but must be explained — it's what an auditor asks.
    if (Number(chosen.bid.totalAmount) > lowest && (reason ?? "").length < MIN_AWARD_REASON)
      return { status: 422, json: { error: "This isn't the lowest quote, so say why you're choosing it, in at least a few words" } };
    awardData = { awardedInviteId: chosen.id, awardedAt: new Date(), awardReason: reason ?? null };
  }

  // Quotes that come before approval: the request goes on to its approvers once one is chosen, or once they're called off.
  const request = event.requisitionId ? await prisma.requisition.findFirst({ where: { id: event.requisitionId, organizationId: org.id }, select: { id: true, requisitionNumber: true, status: true, customFieldAnswers: true } }) : null, before = !!request && settingUp(request);

  // Only one request can win the move; a double-click or race gets a 409.
  const moved = await prisma.sourcingEvent.updateMany({ where: { id, status: { in: rule.from } }, data: { status: rule.to, ...awardData } });
  if (moved.count === 0) return { status: 409, json: { error: "The event changed while you were working — reload and try again" } };

  if (action === "close") wake(org.id, "bid-evaluator", { eventId: id });

  // Any vendor who isn't on your supplier list yet (older events, or invites made before this
  // rule existed) is registered now, so they enter onboarding rather than bypassing it.
  const stillUnregistered = action === "publish" ? event.invites.filter(i => !i.supplierId) : [];
  for (const i of stillUnregistered) {
    const v = await registerNewVendor({ organizationId: org.id, actor: profile, name: i.name, email: i.email, contactName: i.contactName, category: event.category, source: `Sourcing ${event.eventNumber}` });
    await prisma.sourcingInvite.update({ where: { id: i.id }, data: { supplierId: v.supplier.id } });
  }

  let invites: BidInvite[] = [];
  if (action === "publish") {
    const origin = opts.origin;
    invites = await Promise.all(event.invites.map(i => sendBidInvite({ invite: i, event, orgName: org.name, origin })));
  }

  await logAudit({
    organizationId: org.id, userId: profile.id, userName: profile.name,
    action: action === "award" ? "APPROVED" : action === "cancel" ? "CANCELLED" : action === "publish" ? "SENT" : "UPDATED",
    entity: "SOURCING", entityId: id, entityLabel: `${event.eventNumber} ${event.title}`, details: { transition: action, to: rule.to, inviteId, reason },
  });
  // While someone can still turn the choice down, the others aren't told they lost. They hear once it's ordered.
  if (action === "cancel" || (action === "award" && !before)) later(() => tellBidders({ eventId: id, news: action === "cancel" ? "cancelled" : "not-chosen", orgName: org.name }));

  // Awarding a vendor who hasn't finished onboarding is allowed (they may finish while you negotiate),
  // but the buyer is told plainly that nothing can be signed or ordered until they have.
  const warnings: string[] = [];
  if (action === "award" && awardData) {
    const winner = event.invites.find(i => i.id === awardData!.awardedInviteId);
    let supplier: { name: string; status: string; onboardingStage: string | null } | null = winner?.supplier ?? null;
    if (winner && !winner.supplierId) {
      const v = await registerNewVendor({ organizationId: org.id, actor: profile, name: winner.name, email: winner.email, contactName: winner.contactName, category: event.category, source: `Sourcing ${event.eventNumber} (awarded)` });
      await prisma.sourcingInvite.update({ where: { id: winner.id }, data: { supplierId: v.supplier.id } });
      supplier = v.supplier;
    }
    const ready = vendorReadiness(supplier);
    if (ready.ready === false) warnings.push(before ? `${supplier!.name} has to be approved as a supplier first. Then ${request!.requisitionNumber} goes to its approvers by itself.` : ready.reason);
    // Their onboarding is what the request waits for now, so it starts at once.
    if (before && ready.ready === false) { const s = await prisma.supplier.findFirst({ where: { organizationId: org.id, sourcingInvites: { some: { id: awardData.awardedInviteId } } }, select: { id: true, portalInvitedAt: true, contactEmail: true } }); if (s?.contactEmail && !s.portalInvitedAt) wake(org.id, "supplier-invitations", { supplierId: s.id }); }
  }
  if (before && (action === "award" || action === "cancel")) {
    // Loaded late: that also starts sourcing.
    const { moveOn } = await import("@/lib/request-ready"), m = await moveOn({ requisitionId: request!.id, organizationId: org.id, origin: opts.origin }).catch(e => { console.error("[sourcing] request not moved on:", e); return null; });
    if (m?.moved) warnings.push(m.approved ? `${request!.requisitionNumber} didn't need anyone's approval, so it's being ordered.` : `${request!.requisitionNumber} has gone to its approvers.`);
    return { status: 200, json: { status: rule.to, invites, warnings, purchaseOrderId: null } };
  }
  // The award is the human decision. For an event that came from a requisition, everything after it is automatic.
  let purchaseOrderId: string | null = null;
  if (action === "award" && request) {
    const po = await createPoFromAward({ org, profile, id });
    if (po.status === 201) {
      const made = po.json as { purchaseOrder: { id: string }; note?: string };
      purchaseOrderId = made.purchaseOrder.id;
      if (made.note) warnings.push(made.note);
    } else warnings.push(`The purchase order wasn't raised automatically: ${(po.json as { error?: string }).error ?? "unknown reason"}`);
  }
  return { status: 200, json: { status: rule.to, invites, warnings, purchaseOrderId } };
}

export async function createContractFromAward(opts: Actor & { id: string }): Promise<Result> {
  const { org, profile, id } = opts;
  const a = { org, profile };

  const event = await prisma.sourcingEvent.findFirst({
    where: { id, organizationId: a.org.id },
    include: { items: { orderBy: { sequence: "asc" } }, invites: { where: { status: "SUBMITTED" }, include: { bid: { include: { lines: true } } } } },
  });
  if (!event) return { status: 404, json: { error: "Not found" } };
  if (event.status !== "AWARDED" || !event.awardedInviteId) return { status: 422, json: { error: "Award the event first" } };
  if (event.awardedContractId) return { status: 409, json: { error: "A contract was already created from this award", contractId: event.awardedContractId } };
  const early = await notYet(a.org.id, event);
  if (early) return { status: 422, json: { error: early.replace("The order is raised", "The contract can start") } };
  const winner = event.invites.find(i => i.id === event.awardedInviteId);
  if (!winner?.bid) return { status: 422, json: { error: "The winning bid is missing" } };
  // A contract always needs a supplier on file. Register a new vendor now if they aren't yet.
  let contractSupplierId = winner.supplierId;
  if (!contractSupplierId) {
    const v = await registerNewVendor({ organizationId: a.org.id, actor: a.profile, name: winner.name, email: winner.email, contactName: winner.contactName, category: event.category, source: `Sourcing ${event.eventNumber} (awarded)` });
    contractSupplierId = v.supplier.id;
    await prisma.sourcingInvite.update({ where: { id: winner.id }, data: { supplierId: contractSupplierId } });
  }

  const schedule = event.items.map(it => {
    const line = winner.bid!.lines.find(l => l.itemId === it.id);
    const price = line ? Number(line.unitPrice) : 0;
    return `${it.sequence}. ${it.description} — ${Number(it.quantity)}${it.unit ? ` ${it.unit}` : ""} × ${event.currency} ${price} = ${event.currency} ${(price * Number(it.quantity)).toFixed(2)}`;
  }).join("\n");
  const body = `AWARD SCHEDULE (from ${event.eventNumber}: ${event.title})\nSupplier: ${winner.name}\n\n${schedule}\n\nTotal: ${event.currency} ${Number(winner.bid.totalAmount).toFixed(2)}${winner.bid.paymentTerms ? `\nPayment terms offered: ${winner.bid.paymentTerms}` : ""}${winner.bid.leadTimeDays ? `\nLead time offered: ${winner.bid.leadTimeDays} days` : ""}\n\n[Use "Draft with AI" to build the full agreement around this schedule.]`;

  try {
    const contract = await withNumber("CONTRACT", a.org.id, contractNumber => prisma.$transaction(async tx => {
      const c = await tx.contract.create({
        data: {
          organizationId: a.org.id, contractNumber,
          title: `${event.title} — ${winner.name}`, type: "PURCHASE_AGREEMENT", supplierId: contractSupplierId, requisitionId: event.requisitionId, ownerId: a.profile.id,
          description: `Awarded from ${event.eventNumber}.`, // The drafting assistant reads this, so why they were chosen stays on the sourcing event.
          value: winner.bid!.totalAmount, currency: event.currency,
          versions: { create: { versionNumber: 1, body, source: "HUMAN", createdById: a.profile.id, createdByName: a.profile.name, changeNote: `Created from ${event.eventNumber} award` } },
        },
      });
      // Claim it on the event in the same transaction, so two clicks can't make two contracts.
      const claimed = await tx.sourcingEvent.updateMany({ where: { id, awardedContractId: null }, data: { awardedContractId: c.id } });
      if (claimed.count === 0) throw new Error("ALREADY_CREATED");
      return c;
    }));
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "CONTRACT", entityId: contract.id, entityLabel: `${contract.contractNumber} ${contract.title}`, details: { fromSourcing: event.eventNumber } });
    wake(a.org.id, "contract-negotiator", { contractId: contract.id });
    return { status: 201, json: { contract } };
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY_CREATED") return { status: 409, json: { error: "A contract was already created from this award" } };
    throw e;
  }
}

export async function createPoFromAward(opts: Actor & { id: string; /** Whoever asked is told by the caller, along with the rest of it. */ quiet?: boolean }): Promise<Result> {
  const { org, profile, id } = opts;
  const a = { org, profile };

  const event = await prisma.sourcingEvent.findFirst({
    where: { id, organizationId: org.id },
    include: { items: { orderBy: { sequence: "asc" } }, invites: { where: { status: "SUBMITTED" }, include: { bid: { include: { lines: true } }, supplier: true } } },
  });
  if (!event) return { status: 404, json: { error: "Not found" } };
  if (event.status !== "AWARDED" || !event.awardedInviteId) return { status: 422, json: { error: "Award the event first" } };
  if (event.awardedPoId) return { status: 409, json: { error: "A purchase order was already created from this award", poId: event.awardedPoId } };
  const early = await notYet(org.id, event);
  if (early) return { status: 422, json: { error: early } };
  const winner = event.invites.find(i => i.id === event.awardedInviteId);
  if (!winner?.bid) return { status: 422, json: { error: "The winning bid is missing" } };
  // No PO to a vendor who hasn't been through onboarding. A vendor not yet on file is registered now,
  // so they appear in the onboarding queue, and the PO waits until they're Active.
  const poSupplier = winner.supplier;
  if (!winner.supplierId || !poSupplier) {
    const v = await registerNewVendor({ organizationId: org.id, actor: profile, name: winner.name, email: winner.email, contactName: winner.contactName, category: event.category, source: `Sourcing ${event.eventNumber} (awarded)` });
    await prisma.sourcingInvite.update({ where: { id: winner.id }, data: { supplierId: v.supplier.id } });
    const fresh = vendorReadiness(v.supplier);
    return { status: 422, json: { error: fresh.ready === false ? fresh.reason : "Supplier onboarding is required first." } };
  }
  const readiness = vendorReadiness(poSupplier);
  if (readiness.ready === false) return { status: 422, json: { error: readiness.reason } };

  const bid = winner.bid;
  // The order goes to whoever quoted. If that was one of their sites, it is that site's order.
  const places = await sitesOf(org.id, [poSupplier.id]), theirs = places.get(poSupplier.id)?.sites ?? [];
  const quoted = theirs.find(s => !siteProblem(s) && s.contactEmail?.toLowerCase() === winner.email.toLowerCase()) ?? theirs.find(s => s.isMain);
  const site = settle(places, poSupplier.id, quoted?.id, event.deliveryLocation), details = orderDetails(poSupplier, site);
  // A sourcing event that began as a requisition raises the PO for that requisition (once), closing the loop.
  // When only some of its items went out for quotes, the others may have been ordered already.
  const share = event.requisitionId ? partQuoted((await prisma.requisition.findFirst({ where: { id: event.requisitionId, organizationId: org.id }, select: { customFieldAnswers: true } }))?.customFieldAnswers) : null;
  const linkReq = event.requisitionId && (share !== null || !(await prisma.purchaseOrder.findFirst({ where: { requisitionId: event.requisitionId }, select: { id: true } }))) ? event.requisitionId : undefined;
  const coded = event.requisitionId ? await prisma.requisition.findFirst({ where: { id: event.requisitionId, organizationId: org.id }, select: { ...CODED_REQUEST, requiredDate: true, lineItems: true } }) : null;
  const asked = event.items.map(it => fromRequest(coded?.lineItems, it.description));
  // Without a date of its own the request went out with the day the work starts, which isn't when it's finished.
  const needed = !coded?.requiredDate && event.requiredDate?.getTime() === firstStart(asked.map(l => l ?? {}))?.getTime() ? null : event.requiredDate;
  try {
    const po = await withNumber("ORDER", org.id, poNumber => prisma.$transaction(async tx => {
      const created = await tx.purchaseOrder.create({
        data: {
          organizationId: org.id, poNumber, supplierId: winner.supplierId, createdById: profile.id, requisitionId: linkReq,
          chartOfAccountId: coded?.chartOfAccountId ?? undefined, glCoding: (coded?.glCoding as Prisma.InputJsonValue) ?? undefined,
          currency: event.currency, subtotal: bid.totalAmount, taxAmount: 0, totalAmount: bid.totalAmount, ...(share !== null && { approvedTotal: share }),
          deliveryAddress: event.deliveryLocation, expectedDelivery: dueDate(needed, asked.map(l => l ?? {})) ?? undefined,
          ...details, siteId: site?.id, supplierEmail: winner.email, paymentTerms: bid.paymentTerms ?? details.paymentTerms,
          notes: `Awarded from ${event.eventNumber}: ${event.title}`, // The supplier reads this, so why they were chosen stays on the sourcing event.
          lineItems: {
            create: inOrder(event.items).map((it, i) => {
              const line = bid.lines.find(l => l.itemId === it.id);
              const unitPrice = line ? Number(line.unitPrice) : 0;
              // The quote asked for the item. What kind it is, and when the work runs, come from the request.
              const l = asked[i], fixed = l?.pricingType === "AMOUNT" && Number(it.quantity) === 1;
              return { createdAt: it.createdAt, description: it.description, partNumber: partFrom(coded?.lineItems, it.description, winner.supplierId), ...(l && { itemType: l.itemType, pricingType: fixed ? "AMOUNT" as const : "QUANTITY" as const, startDate: l.startDate, endDate: l.endDate, scope: l.scope }), unit: fixed ? null : it.unit, quantity: it.quantity, unitPrice, lineTotal: unitPrice * Number(it.quantity), supplierId: winner.supplierId, ...codeFromRequest(coded, it.description) };
            }),
          },
        },
      });
      const claimed = await tx.sourcingEvent.updateMany({ where: { id, awardedPoId: null }, data: { awardedPoId: created.id } });
      if (claimed.count === 0) throw new Error("ALREADY_CREATED");
      return created;
    }));
    await logAudit({ organizationId: org.id, userId: profile.id, userName: profile.name, action: "CREATED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { fromSourcing: event.eventNumber } });
    let note: string | undefined;
    const held: Held[] = [];
    if (linkReq) {
      const req = await prisma.requisition.findUnique({ where: { id: linkReq }, select: { id: true, requisitionNumber: true, title: true, totalAmount: true, customFieldAnswers: true, requestor: { select: { name: true, email: true } } } });
      await prisma.requisition.update({ where: { id: linkReq }, data: { status: "PO_CREATED" } }).catch(() => {});
      // Choosing the winner was the decision. Within what was approved, the order goes straight out; above it, someone looks first.
      const lineItems = await prisma.purchaseOrderLineItem.findMany({ where: { purchaseOrderId: po.id }, select: { lineTotal: true } });
      const status = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, select: WITH_APPROVAL });
      if (approvalOf(status) !== "given") {
        // Dearer than what was approved: choosing the winner doesn't settle that, someone else does.
        held.push({ why: "higher" });
        const asked = await askAboutHigherOrder({ organizationId: org.id, actor: profile, poId: po.id });
        note = asked.json.error ?? "The order costs more than was approved, so it goes to the supplier once someone else agrees to it.";
      } else if (req && mayRelease({ totalAmount: po.totalAmount, approvedTotal: po.approvedTotal, requisition: req, lineItems })) {
        const sent = await sendPurchaseOrder({ poId: po.id, organizationId: org.id, actorName: profile.name, actorId: profile.id });
        if ("error" in sent) { if (sent.waits) { held.push({ why: "contract", supplier: winner.name }); note = `${sent.error}.`; } else console.error("[award] order not sent, left as DRAFT:", sent.error); }
        else po.status = "SENT";
      }
      if (req && !opts.quiet) await tellRequester(req, "ordered", { poNumber: po.poNumber, held });
      // Quotes that came before approval: the others hear only now that it has really been ordered.
      if (req && firstOf(req.customFieldAnswers)) later(() => tellBidders({ eventId: id, news: "not-chosen", orgName: org.name }));
    }
    return { status: 201, json: { purchaseOrder: po, note, held } };
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY_CREATED") return { status: 409, json: { error: "A purchase order was already created from this award" } };
    throw e;
  }
}
