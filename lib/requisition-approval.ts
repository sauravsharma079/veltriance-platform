import { Prisma, RequisitionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { canActOnStep, soleAdminSteps, STATUS_FOR_STEP } from "@/lib/approval-matrix";
import { withNumber } from "@/lib/numbering";
import { sendPurchaseOrder } from "@/lib/po-send";
import { tellRequester, type Held } from "@/lib/requester-notify";
import { hasModule } from "@/lib/licensing";
import { startSourcing } from "@/lib/orchestrator";
import { activeDelegators } from "@/lib/approval-delegation";
import { notifyCurrentApprovers } from "@/lib/approval-notify";
import { dropUnsentOrders } from "@/lib/direct-order-drop";
import { isDirect } from "@/lib/order-approval";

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
}): Promise<Result> {
  const { organizationId, requisitionId: id, actor, decision } = opts;
  const requisition = await prisma.requisition.findUnique({
    where: { id },
    include: { approvalSteps: { orderBy: { sequence: "asc" } }, requestor: { select: { id: true, name: true, email: true } } },
  });
  if (!requisition || requisition.organizationId !== organizationId) return { status: 404, json: { error: "Not found" } };

  // Steps sharing a sequence number are a parallel group; "current" is the lowest sequence with anything pending.
  const pending = requisition.approvalSteps.filter(s => s.status === "PENDING");
  if (pending.length === 0) return { status: 400, json: { error: "This request has already been decided. Reload the page to see the outcome." } };
  const currentSequence = Math.min(...pending.map(s => s.sequence));
  const currentGroup = pending.filter(s => s.sequence === currentSequence);

  const alone = await soleAdminSteps(organizationId, actor, requisition.requestorId, currentGroup), selfApproved = alone.length > 0;
  if (requisition.requestorId === actor.id && !selfApproved) return { status: 403, json: { error: "You made this request, so someone else has to decide it" } };

  // Someone may act on their own step — or on one belonging to a colleague who is out of office and named them.
  const delegators = await activeDelegators(actor.id);
  const myStep = alone[0] ?? currentGroup.find(s => canActOnStep(s, actor, requisition.requestorId)) ?? currentGroup.find(s => s.approverId && delegators.includes(s.approverId));
  if (!myStep) return { status: 403, json: { error: "You're not authorized to act on this approval step" } };
  const onBehalfOf = !selfApproved && myStep.approverId && myStep.approverId !== actor.id && delegators.includes(myStep.approverId) && !canActOnStep(myStep, actor, requisition.requestorId) ? myStep.approverId : null;
  const note = [opts.comment?.trim(), onBehalfOf ? "(decided as delegate while the approver was out of office)" : "", opts.via === "email" ? "(via email link)" : ""].filter(Boolean).join(" ");

  // Claim the decision first. If two people (or an email click and an app click) decide at the same
  // instant, exactly one wins and the other is told, rather than both being applied.
  const claimed = await prisma.approvalStep.updateMany({
    where: { id: myStep.id, status: "PENDING" },
    data: { status: decision === "REJECT" ? "REJECTED" : "APPROVED", comment: note || null, decidedAt: new Date(), approverId: actor.id },
  });
  if (claimed.count === 0) return { status: 409, json: { error: "This approval was just decided by someone else." } };

  const audit = (action: "APPROVED" | "REJECTED", details: Record<string, unknown>) =>
    logAudit({ organizationId, userId: actor.id, userName: actor.name, action, entity: "REQUISITION", entityId: id, entityLabel: requisition.requisitionNumber, details: { ...details, via: opts.via ?? "app", ...(onBehalfOf && { onBehalfOf }), ...(selfApproved && { selfApproved: true }) } });

  if (decision === "REJECT") {
    // A single veto kills the requisition regardless of ANY/ALL mode.
    await prisma.$transaction([
      prisma.approvalStep.updateMany({ where: { requisitionId: id, status: "PENDING" }, data: { status: "SKIPPED" } }),
      prisma.requisition.update({ where: { id }, data: { status: "REJECTED" } }),
    ]);
    await dropUnsentOrders(id, `Not approved by ${actor.name}${opts.comment ? `: ${opts.comment}` : ""}`);
    await audit("REJECTED", { comment: opts.comment });
    await tellRequester(requisition, "rejected", { by: actor.name, comment: opts.comment });
    return { status: 200, json: { status: "REJECTED" } };
  }

  const others = currentGroup.filter(s => s.id !== myStep.id);
  if (myStep.approverMode === "ALL" && others.length > 0) {
    // ALL mode: wait for the rest of the group before the requisition moves on.
    await audit("APPROVED", { comment: opts.comment, step: myStep.stepType, waitingOn: others.length });
    return { status: 200, json: { status: requisition.status, waitingOn: others.length } };
  }

  const nextGroup = requisition.approvalSteps.filter(s => s.sequence === currentSequence + 1);
  const fullyApproved = nextGroup.length === 0;
  const newStatus = fullyApproved ? RequisitionStatus.APPROVED : STATUS_FOR_STEP[nextGroup[0].stepType];
  await prisma.$transaction([
    ...(others.length > 0 ? [prisma.approvalStep.updateMany({ where: { id: { in: others.map(s => s.id) } }, data: { status: "SKIPPED" } })] : []),
    prisma.requisition.update({ where: { id }, data: { status: newStatus } }),
  ]);
  await audit("APPROVED", { comment: opts.comment, step: myStep.stepType, fullyApproved });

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
 * each distinct supplier gets its own PO, so a buyer's line items are never silently sent to the
 * wrong vendor merged in with someone else's. Lines with no supplier land on one DRAFT PO with no
 * supplier set, for procurement to assign. If a PO can't be sent (no supplier email, supplier not yet
 * onboarded, no price yet) it is left as a DRAFT. One held only for onboarding goes out by itself once they're
 * approved (lib/intake/release.ts); the rest wait for Procurement.
 */
export async function createPurchaseOrder(requisitionId: string, organizationId: string, actor: Actor) {
  const fullReq = await prisma.requisition.findUnique({
    where: { id: requisitionId },
    include: { lineItems: { include: { supplier: { select: { name: true, status: true, contactEmail: true, paymentTerms: true, poTransmissionMethod: true, cxmlEndpoint: true } } } } },
  });
  if (!fullReq) return [];

  const groups = new Map<string, typeof fullReq.lineItems>();
  for (const li of fullReq.lineItems) {
    const key = li.supplierId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), li]);
  }
  const multi = groups.size > 1;
  const pos: (Awaited<ReturnType<typeof prisma.purchaseOrder.create>> & { heldFor?: Held })[] = [];

  for (const [supplierId, lines] of groups) {
    const primary = lines[0];
    const subtotal = lines.reduce((s, li) => s + Number(li.lineTotal), 0);
    const tax = lines.reduce((s, li) => s + Number(li.taxAmount ?? 0), 0);
    const po = await withNumber("ORDER", organizationId, poNumber => prisma.purchaseOrder.create({
      data: {
        organizationId, poNumber, requisitionId, supplierId: supplierId || undefined, createdById: actor.id,
        currency: fullReq.currency, subtotal, taxAmount: tax, totalAmount: subtotal + tax,
        deliveryAddress: fullReq.deliveryLocation, expectedDelivery: fullReq.requiredDate ?? undefined,
        chartOfAccountId: fullReq.chartOfAccountId ?? undefined, glCoding: (fullReq.glCoding as Prisma.InputJsonValue) ?? undefined,
        routingMethod: primary.supplier?.poTransmissionMethod ?? "EMAIL", cxmlEndpoint: primary.supplier?.cxmlEndpoint ?? undefined,
        supplierEmail: primary.supplier?.contactEmail ?? undefined, paymentTerms: primary.supplier?.paymentTerms ?? undefined,
        notes: [fullReq.description ?? fullReq.businessJustification ?? undefined, multi ? `Part of ${fullReq.requisitionNumber} — this supplier's lines only.` : undefined].filter(Boolean).join(" ") || undefined,
        lineItems: {
          create: lines.map(li => ({
            description: li.description, itemType: li.itemType, pricingType: li.pricingType, unit: li.unit, quantity: li.quantity, unitPrice: li.unitPrice, lineTotal: li.lineTotal,
            // { "1": "BA01", "2": "CC001", "3": "4500" } → "BA01 - CC001 - 4500"
            glAccount: (li.glCoding ? Object.values(li.glCoding as Record<string, string>).join(" - ") : null) ?? li.glAccount ?? undefined,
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
      if ("error" in sent) { heldFor = { why: "sending", supplier: primary.supplier?.name }; console.error("[approve] PO auto-send failed, left as DRAFT:", sent.error); }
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
    if ("error" in sent) { held.push({ why: "sending", supplier }); console.error("[approve] direct order not sent, left as DRAFT:", sent.error); }
  }
  await tellRequester(req, "approved", { poNumber: orders.map(o => o.poNumber).join(", ") || undefined, held });
  return req.purchaseOrders;
}

/**
 * A request is fully approved (by people, or by policy). What happens next is decided by policy, not by
 * someone remembering to do it: above the quote threshold it goes out to competitive quotes; otherwise the
 * PO is raised and sent. Safe to call twice — an existing PO or sourcing event is returned, not duplicated.
 */
export async function routeApproved(opts: { requisitionId: string; organizationId: string; actor: Actor }) {
  const req = await prisma.requisition.findUnique({ where: { id: opts.requisitionId }, include: { organization: { select: { licensedModules: true, licenseExpiresAt: true } }, requestor: { select: { name: true, email: true } }, purchaseOrders: { select: { id: true, poNumber: true } } } });
  if (!req || req.organizationId !== opts.organizationId) return null;
  if (isDirect(req.customFieldAnswers)) return { purchaseOrders: await sendDirectOrder(req), sourcingEventId: null };
  if (req.purchaseOrders.length > 0) return { purchaseOrders: req.purchaseOrders, sourcingEventId: req.sourcingEventId };
  if (req.requireSourcing && (req.sourcingEventId || hasModule(req.organization, "SOURCING"))) {
    if (req.sourcingEventId) return { purchaseOrders: [], sourcingEventId: req.sourcingEventId };
    const ev = await startSourcing({ requisitionId: req.id, organizationId: opts.organizationId });
    await tellRequester(req, "sourcing");
    return { purchaseOrders: [], sourcingEventId: ev?.id ?? null };
  }
  const pos = await createPurchaseOrder(req.id, opts.organizationId, opts.actor);
  if (pos.length > 0) await prisma.requisition.update({ where: { id: req.id }, data: { status: "PO_CREATED" } }).catch(() => {});
  await tellRequester(req, "approved", { poNumber: pos.map(p => p.poNumber).join(", ") || undefined, held: pos.flatMap(p => (p.heldFor ? [p.heldFor] : [])) });
  return { purchaseOrders: pos, sourcingEventId: null };
}
