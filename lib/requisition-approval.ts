import { Prisma, RequisitionStatus } from "@prisma/client";
import { codeFromRequest } from "@/lib/account-codes-server";
import { prisma } from "@/lib/prisma";
import { firstOf, settingUp } from "@/lib/before-approval";
import { logAudit } from "@/lib/audit";
import { canActOnStep, soleAdminSteps, statusAt } from "@/lib/approval-matrix";
import { stepFor } from "@/lib/requisition-access";
import { dueDate, inOrder, LINE_ORDER } from "@/lib/lines";
import { withNumber } from "@/lib/numbering";
import { sendPurchaseOrder } from "@/lib/po-send";
import { tellRequester, type Held } from "@/lib/requester-notify";
import { hasModule } from "@/lib/licensing";
import { startSourcing } from "@/lib/orchestrator";
import { activeDelegators } from "@/lib/approval-delegation";
import { notifyCurrentApprovers } from "@/lib/approval-notify";
import { dropUnsentOrders } from "@/lib/direct-order-drop";
import { isDirect } from "@/lib/order-approval";
import { needsQuote, partQuoted } from "@/lib/part-quotes";
import { startContracts } from "@/lib/request-contract";
import { closeQuotes } from "@/lib/request-quotes";
import { orderDetails } from "@/lib/supplier-sites";
import { settle, sitesOf } from "@/lib/supplier-sites-server";
import { briefFor } from "@/lib/supplier-view";

export type Result = { status: number; json: unknown };
export type Actor = { id: string; name: string; role: string };

/**
 * Applies one approver's decision to a requisition. The single place approval rules live, used by
 * the app, by the one-click email link and (later) by agents — so they can never disagree.
 */
export async function decideStep(opts: {
  organizationId: string; requisitionId: string; actor: Actor;
  decision: "APPROVE" | "REJECT"; comment?: string; via?: "app" | "email";
  origin?: string;
  /** The step being answered, when whoever asks knows. */
  stepId?: string;
}): Promise<Result> {
  const { organizationId, requisitionId: id, actor, decision } = opts;
  const requisition = await prisma.requisition.findUnique({
    where: { id },
    include: { approvalSteps: { orderBy: { sequence: "asc" } }, requestor: { select: { id: true, name: true, email: true } }, organization: { select: { name: true } } },
  });
  if (!requisition || requisition.organizationId !== organizationId) return { status: 404, json: { error: "Not found" } };

  // Steps sharing a sequence number are open together; "current" is the lowest sequence with anything pending.
  const pending = requisition.approvalSteps.filter(s => s.status === "PENDING");
  if (settingUp(requisition)) return { status: 409, json: { error: "This request is still getting its quotes or its supplier approved. You're asked as soon as that's done" } };
  if (pending.length === 0) return { status: 400, json: { error: "This request has already been decided. Reload the page to see the outcome." } };
  const currentSequence = Math.min(...pending.map(s => s.sequence));
  const currentGroup = pending.filter(s => s.sequence === currentSequence);

  const alone = await soleAdminSteps(organizationId, actor, requisition.requestorId, currentGroup), selfApproved = alone.length > 0;
  if (requisition.requestorId === actor.id && !selfApproved) return { status: 403, json: { error: "You made this request, so someone else has to decide it" } };

  // Someone may act on their own step — or on one belonging to a colleague who is out of office and named them.
  const delegators = await activeDelegators(actor.id);
  // With reviews side by side, the page says which one it's for, so an answer never lands on a different one.
  const choice = opts.stepId ? currentGroup.filter(s => s.id === opts.stepId) : currentGroup;
  if (choice.length === 0) return { status: 409, json: { error: "This step has just been decided. Reload the page to see where the request is." } };
  const myStep = alone.find(s => choice.includes(s)) ?? stepFor(choice, actor, requisition.requestorId, delegators);
  if (!myStep) return { status: 403, json: { error: "You're not authorized to act on this approval step" } };
  const onBehalfOf = !selfApproved && myStep.approverId && myStep.approverId !== actor.id && delegators.includes(myStep.approverId) && !canActOnStep(myStep, actor, requisition.requestorId) ? myStep.approverId : null;
  const note = [opts.comment?.trim(), onBehalfOf ? "(decided as delegate while the approver was out of office)" : "", opts.via === "email" ? "(via email link)" : ""].filter(Boolean).join(" ");

  // One decision on a request at a time. Two people can answer at the same instant: on the same step exactly one counts and
  // the other is told, and on the last two reviews exactly one of them sees that nothing is left and moves the request on.
  const outcome = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Requisition" WHERE id = ${id} FOR UPDATE`;
    const claimed = await tx.approvalStep.updateMany({
      where: { id: myStep.id, status: "PENDING" },
      data: { status: decision === "REJECT" ? "REJECTED" : "APPROVED", comment: note || null, decidedAt: new Date(), approverId: actor.id },
    });
    if (claimed.count === 0) return null;
    if (decision === "REJECT") {
      // A single veto kills the requisition, whatever else is still open.
      await tx.approvalStep.updateMany({ where: { requisitionId: id, status: "PENDING" }, data: { status: "SKIPPED" } });
      await tx.requisition.update({ where: { id }, data: { status: "REJECTED" } });
      return { status: RequisitionStatus.REJECTED, waitingOn: 0, left: 0 };
    }
    // Where one answer is enough, the others asked on this same review needn't answer. Reviews beside it still do.
    if (myStep.approverMode !== "ALL") await tx.approvalStep.updateMany({ where: { requisitionId: id, status: "PENDING", sequence: myStep.sequence, stepType: myStep.stepType, stepLabel: myStep.stepLabel }, data: { status: "SKIPPED" } });
    const left = await tx.approvalStep.findMany({ where: { requisitionId: id, status: "PENDING" }, orderBy: { sequence: "asc" }, select: { sequence: true, stepType: true, stepLabel: true } }), status = statusAt(left);
    await tx.requisition.update({ where: { id }, data: { status } });
    return { status, waitingOn: left.filter(s => s.sequence === myStep.sequence).length, left: left.length };
  });
  if (!outcome) return { status: 409, json: { error: "This approval was just decided by someone else." } };

  const audit = (action: "APPROVED" | "REJECTED", details: Record<string, unknown>) =>
    logAudit({ organizationId, userId: actor.id, userName: actor.name, action, entity: "REQUISITION", entityId: id, entityLabel: requisition.requisitionNumber, details: { ...details, via: opts.via ?? "app", ...(onBehalfOf && { onBehalfOf }), ...(selfApproved && { selfApproved: true }) } });

  if (decision === "REJECT") {
    await dropUnsentOrders(id, `Not approved by ${actor.name}${opts.comment ? `: ${opts.comment}` : ""}`);
    await audit("REJECTED", { comment: opts.comment });
    // Nobody is going to order from the quote that was chosen, so the suppliers are told.
    if (firstOf(requisition.customFieldAnswers)) await closeQuotes({ organizationId, eventId: requisition.sourcingEventId, orgName: requisition.organization.name, by: actor });
    await tellRequester(requisition, "rejected", { by: actor.name, comment: opts.comment });
    return { status: 200, json: { status: "REJECTED" } };
  }

  const newStatus = outcome.status, fullyApproved = outcome.left === 0, step = { step: myStep.stepType, ...(myStep.stepLabel && { review: myStep.stepLabel }) };
  if (outcome.waitingOn > 0) {
    // Others at this position still have to answer. They were asked when it opened, so nobody is told again.
    await audit("APPROVED", { comment: opts.comment, ...step, waitingOn: outcome.waitingOn });
    return { status: 200, json: { status: newStatus, waitingOn: outcome.waitingOn } };
  }
  await audit("APPROVED", { comment: opts.comment, ...step, fullyApproved });

  if (!fullyApproved) {
    // Push the next approver(s) their request straight away.
    await notifyCurrentApprovers({ requisitionId: id, origin: opts.origin }).catch(e => console.error("[approval] notify failed:", e));
    return { status: 200, json: { status: newStatus } };
  }

  const routed = await routeApproved({ requisitionId: requisition.id, organizationId, actor }).catch(e => { console.error("[approve] routing failed:", e); return null; });
  return { status: 200, json: { status: newStatus, purchaseOrderIds: routed?.purchaseOrders?.map(p => p.id) ?? [], sourcingEventId: routed?.sourcingEventId ?? null } };
}

/**
 * When fully approved, raise the PO(s) and transmit each to its supplier right away — no "review the
 * draft, then send" step. A requisition can carry lines from several suppliers (or none chosen yet);
 * each distinct supplier (and each of their sites) gets its own PO, so a buyer's line items are never silently sent to the
 * wrong vendor merged in with someone else's. Lines with no supplier land on one DRAFT PO with no
 * supplier set, for procurement to assign. If a PO can't be sent (no supplier email, supplier not yet
 * onboarded, no price yet) it is left as a DRAFT. One held only for onboarding goes out by itself once they're
 * approved (lib/intake/release.ts); the rest wait for Procurement.
 */
export async function createPurchaseOrder(requisitionId: string, organizationId: string, actor: Actor, /** Leave out what still has to be quoted on, or the items a quote settled, by id. */ leaveOut?: "unsettled" | string[]) {
  const settledOnly = leaveOut === "unsettled" || !!leaveOut?.length;
  const found = await prisma.requisition.findUnique({
    where: { id: requisitionId },
    include: { lineItems: { orderBy: LINE_ORDER, include: { supplier: { select: { name: true, status: true, contactName: true, contactEmail: true, paymentTerms: true, poTransmissionMethod: true, cxmlEndpoint: true } } } } },
  });
  if (!found) return [];
  const fullReq = settledOnly ? { ...found, lineItems: found.lineItems.filter(l => (leaveOut === "unsettled" ? !needsQuote(l) : !leaveOut!.includes(l.id))) } : found;
  const places = await sitesOf(organizationId, fullReq.lineItems.flatMap(l => (l.supplierId ? [l.supplierId] : [])));
  const siteFor = (l: { supplierId: string | null; siteId: string | null }) => settle(places, l.supplierId, l.siteId, fullReq.deliveryLocation);

  // Two sites of one supplier are two orders: each goes to the people who will fill it.
  const groups = new Map<string, typeof fullReq.lineItems>();
  for (const li of fullReq.lineItems) {
    const key = `${li.supplierId ?? ""}|${siteFor(li)?.id ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), li]);
  }
  const multi = groups.size > 1;
  const pos: (Awaited<ReturnType<typeof prisma.purchaseOrder.create>> & { heldFor?: Held })[] = [];

  for (const lines of groups.values()) {
    const primary = lines[0], supplierId = primary.supplierId, site = siteFor(primary);
    const subtotal = lines.reduce((s, li) => s + Number(li.lineTotal), 0);
    const tax = lines.reduce((s, li) => s + Number(li.taxAmount ?? 0), 0);
    const po = await withNumber("ORDER", organizationId, poNumber => prisma.purchaseOrder.create({
      data: {
        organizationId, poNumber, requisitionId, supplierId: supplierId || undefined, siteId: site?.id, createdById: actor.id,
        currency: fullReq.currency, subtotal, taxAmount: tax, totalAmount: subtotal + tax, ...(settledOnly && { approvedTotal: subtotal + tax }),
        deliveryAddress: fullReq.deliveryLocation, expectedDelivery: dueDate(fullReq.requiredDate, lines) ?? undefined,
        chartOfAccountId: fullReq.chartOfAccountId ?? undefined, glCoding: (fullReq.glCoding as Prisma.InputJsonValue) ?? undefined,
        ...(primary.supplier && orderDetails(primary.supplier, site)),
        notes: briefFor(fullReq),
        lineItems: {
          create: inOrder(lines).map(li => ({
            createdAt: li.createdAt, description: li.description, partNumber: li.partNumber, itemType: li.itemType, pricingType: li.pricingType, unit: li.unit, quantity: li.quantity, unitPrice: li.unitPrice, lineTotal: li.lineTotal, startDate: li.startDate, endDate: li.endDate, scope: li.scope,
            ...codeFromRequest({ ...fullReq, lineItems: [li] }, li.description),
            supplierId: li.supplierId ?? undefined,
          })),
        },
      },
    }));
    await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "CREATED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { fromRequisition: fullReq.requisitionNumber, ...(multi && { splitOf: fullReq.requisitionNumber }) } });
    let heldFor: Held | undefined;
    if (!supplierId) heldFor = { why: "supplier" };
    // An order for nothing would reach the supplier as a promise to pay nothing. A person fills in the price first.
    else if (lines.some(l => Number(l.lineTotal) <= 0)) heldFor = { why: "price", supplier: primary.supplier?.name };
    else if (primary.supplier?.status === "PENDING_APPROVAL") heldFor = { why: "onboarding", supplier: primary.supplier.name };
    else {
      const sent = await sendPurchaseOrder({ poId: po.id, organizationId, actorName: "Ocriwa (auto-sent on approval)" });
      if ("error" in sent) { heldFor = { why: sent.waits ?? "sending", supplier: primary.supplier?.name }; if (!sent.waits) console.error("[approve] PO auto-send failed, left as DRAFT:", sent.error); }
      else po.status = "SENT"; // keep what we return in step with what sendPurchaseOrder just wrote
    }
    pos.push(Object.assign(po, { heldFor }));
  }
  return pos;
}

/** The order was written before its approval, so there's nothing to raise: it goes out as it is. */
async function sendDirectOrder(req: { id: string; organizationId: string; requisitionNumber: string; title: string; requestor: { name: string; email: string }; purchaseOrders: { id: string; poNumber: string }[] }) {
  const claimed = await prisma.requisition.updateMany({ where: { id: req.id, status: "APPROVED" }, data: { status: "PO_CREATED" } });
  if (claimed.count === 0) return req.purchaseOrders;
  const orders = await prisma.purchaseOrder.findMany({ where: { requisitionId: req.id, status: "DRAFT" }, select: { id: true, poNumber: true, routingMethod: true, supplier: { select: { name: true } }, lineItems: { select: { lineTotal: true } } } }), held: Held[] = [];
  for (const o of orders) {
    const supplier = o.supplier?.name;
    if (o.lineItems.some(l => Number(l.lineTotal) <= 0)) { held.push({ why: "price", supplier }); continue; }
    if (o.routingMethod === "MANUAL") { held.push({ why: "yours", supplier }); continue; }
    const sent = await sendPurchaseOrder({ poId: o.id, organizationId: req.organizationId, actorName: "Ocriwa (auto-sent on approval)" });
    if ("error" in sent) { held.push({ why: sent.waits ?? "sending", supplier }); if (!sent.waits) console.error("[approve] direct order not sent, left as DRAFT:", sent.error); }
  }
  await tellRequester(req, "approved", { poNumber: orders.map(o => o.poNumber).join(", ") || undefined, held });
  return req.purchaseOrders;
}

type Approved = { id: string; organizationId: string; requisitionNumber: string; title: string; requireSourcing: boolean; requireContract: boolean; sourcingEventId: string | null; customFieldAnswers: unknown; organization: { id: string; name: string }; requestor: { name: string; email: string }; lineItems: { id: string }[] };
/** Its quotes and supplier were settled before anyone approved it, so there's nothing left to wait for but the contract. */
async function orderSettled(req: Approved, actor: Actor) {
  const quoted = req.requireSourcing && req.sourcingEventId ? firstOf(req.customFieldAnswers)?.quoted ?? [] : [], orders: { id: string; poNumber: string; heldFor?: Held }[] = [];
  if (req.lineItems.some(l => !quoted.includes(l.id))) orders.push(...(await createPurchaseOrder(req.id, req.organizationId, actor, quoted)));
  let missing = false;
  if (quoted.length) {
    // Loaded late: sourcing also routes requests.
    const { createPoFromAward } = await import("@/lib/sourcing-actions"), r = await createPoFromAward({ org: req.organization, profile: actor, id: req.sourcingEventId!, quiet: true });
    const j = r.json as { purchaseOrder?: { id: string; poNumber: string }; held?: Held[]; error?: string };
    if (r.status === 201) orders.push({ ...j.purchaseOrder!, heldFor: j.held?.[0] });
    else { missing = true; console.error("[approve] order not raised from the quote:", j.error); }
  }
  if (orders.length > 0 && !missing) await prisma.requisition.updateMany({ where: { id: req.id, status: "APPROVED" }, data: { status: "PO_CREATED" } });
  // Orders that wait for something else first never got as far as asking for it.
  if (req.requireContract) await startContracts({ requisitionId: req.id, organizationId: req.organizationId }).catch(e => console.error("[approve] contract not started:", e));
  await tellRequester(req, "approved", { poNumber: orders.map(p => p.poNumber).join(", ") || undefined, held: [...orders.flatMap(p => (p.heldFor ? [p.heldFor] : [])), ...(missing ? [{ why: "raising" as const }] : [])] });
  return { purchaseOrders: orders, sourcingEventId: quoted.length ? req.sourcingEventId : null };
}

/**
 * A request is fully approved (by people, or by policy), so it's ordered. Its quotes came before that. One approved
 * before quotes came first may still need them: then it goes out for quotes now, and the order follows the award.
 * Safe to call twice — an existing PO or sourcing event is returned, not duplicated.
 */
export async function routeApproved(opts: { requisitionId: string; organizationId: string; actor: Actor }) {
  const req = await prisma.requisition.findUnique({ where: { id: opts.requisitionId }, include: { organization: { select: { id: true, name: true, licensedModules: true, licenseExpiresAt: true } }, requestor: { select: { name: true, email: true } }, purchaseOrders: { select: { id: true, poNumber: true } }, lineItems: { select: { id: true } } } });
  if (!req || req.organizationId !== opts.organizationId) return null;
  if (isDirect(req.customFieldAnswers)) return { purchaseOrders: await sendDirectOrder(req), sourcingEventId: null };
  if (firstOf(req.customFieldAnswers)) return req.purchaseOrders.length > 0 ? { purchaseOrders: req.purchaseOrders, sourcingEventId: req.sourcingEventId } : orderSettled(req, opts.actor);
  const part = req.requireSourcing && partQuoted(req.customFieldAnswers) !== null && hasModule(req.organization, "SOURCING");
  if (req.purchaseOrders.length > 0 && !(part && !req.sourcingEventId)) return { purchaseOrders: req.purchaseOrders, sourcingEventId: req.sourcingEventId };
  if (req.requireSourcing && (req.sourcingEventId || hasModule(req.organization, "SOURCING"))) {
    if (req.sourcingEventId) return { purchaseOrders: [], sourcingEventId: req.sourcingEventId };
    // What already has a supplier and a price doesn't wait for the quotes on the rest.
    const pos = part && req.purchaseOrders.length === 0 ? await createPurchaseOrder(req.id, opts.organizationId, opts.actor, "unsettled") : [];
    const ev = await startSourcing({ requisitionId: req.id, organizationId: opts.organizationId });
    if (pos.length && req.requireContract) await startContracts({ requisitionId: req.id, organizationId: opts.organizationId }).catch(e => console.error("[approve] contract not started:", e));
    await tellRequester(req, "sourcing", { poNumber: pos.map(p => p.poNumber).join(", ") || undefined, held: pos.flatMap(p => (p.heldFor ? [p.heldFor] : [])) });
    return { purchaseOrders: pos, sourcingEventId: ev?.id ?? null };
  }
  const pos = await createPurchaseOrder(req.id, opts.organizationId, opts.actor);
  if (pos.length > 0) await prisma.requisition.update({ where: { id: req.id }, data: { status: "PO_CREATED" } }).catch(() => {});
  // Orders that wait for something else first never got as far as asking for it.
  if (req.requireContract) await startContracts({ requisitionId: req.id, organizationId: opts.organizationId }).catch(e => console.error("[approve] contract not started:", e));
  await tellRequester(req, "approved", { poNumber: pos.map(p => p.poNumber).join(", ") || undefined, held: pos.flatMap(p => (p.heldFor ? [p.heldFor] : [])) });
  return { purchaseOrders: pos, sourcingEventId: null };
}
