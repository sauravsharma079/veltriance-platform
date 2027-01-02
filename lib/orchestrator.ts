import { ORDERED, spentOn, WITH_PRICE } from "@/lib/request-amount";
import { awardsFor } from "@/lib/request-awards";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email";
import { resolveApprovalSteps } from "@/lib/approval-matrix";
import { contractByDefault } from "@/lib/default-route";
import { needsQuote, partQuoted } from "@/lib/part-quotes";
import { answerRules, factsOf, withCodeReviews, type Booked } from "@/lib/request-rules";
import { settingUp } from "@/lib/before-approval";
import { checkBudgets, type BudgetCheckResult } from "@/lib/budget";
import { evaluatePolicies, type PolicyDecision, type PolicyFacts } from "@/lib/policy";
import { hasModule } from "@/lib/licensing";
import { newSigningToken, publicBaseUrl } from "@/lib/contracts";
import { firstStart, kindOf, LINE_ORDER, termsOf } from "@/lib/lines";
import { withNumber } from "@/lib/numbering";
import { transitionEvent } from "@/lib/sourcing-actions";
import { signLink } from "@/lib/signed-links";
import { briefFor } from "@/lib/supplier-view";

// The orchestrator is what turns separate modules into one autonomous chain. Rules decide the route;
// the agents and the people are used where judgement is genuinely needed.

const ACTIVE_REQ = ["SUBMITTED", "MANAGER_APPROVAL", "DIRECTOR_APPROVAL", "PROCUREMENT_REVIEW", "FINANCE_APPROVAL", "APPROVED", "PO_CREATED"] as const;
const signedIn = { AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] };
const daysAgo = (d: Date) => Math.floor((Date.now() - d.getTime()) / 86_400_000);

export type RequestPlan = { decision: PolicyDecision; budget: BudgetCheckResult; policyException: boolean; policyExceptionNote: string | null; /** A policy sends all of it out for quotes, not just what has no supplier or price yet. */ quoteAll: boolean; /** The contract is asked for because the services are large, not by a policy. */ contractForServices: boolean; /** Stopped by one of their own submission rules. */ ruled: boolean; /** From submission warnings, for the requester. */ warnings: string[]; /** How its suppliers stand, as the rules saw it. */ choice: string[]; /** Kept informed, without deciding. */ watchers: { userId: string; why: string }[] };

/**
 * How should this request travel? Combines the org's approval rules, its budgets and its policy rules
 * into one answer. Called when a request is submitted — from chat intake or from a saved draft.
 */
export async function planRequisition(r: {
  organizationId: string; requestorId: string; amount: number; currency: string;
  category: string | null; department: string | null; costCenter: string | null; supplierIds: string[]; requisitionId?: string; unpriced?: boolean; unsourced?: boolean; exception?: boolean; excludeOrderId?: string;
  /** Said outright: nobody has been chosen, and Procurement is to find someone. */ findSupplier?: boolean;
  /** What the services on it come to. */ services?: number; costCenters?: (string | null | undefined)[]; kinds?: string[]; priority?: string | null; booked?: Booked[]; /** How its suppliers stood when it was submitted, when it's being looked at again. */ choice?: string[];
}): Promise<RequestPlan> {
  const about = { ...r, costCenters: [r.costCenter, ...(r.costCenters ?? [])] }, seen = await factsOf(r.organizationId, about);
  const [org, own, ruled, saved, budget, suppliers, contracts, recent] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId }, select: { licensedModules: true, licenseExpiresAt: true } }),
    resolveApprovalSteps(r.organizationId, r.amount, r.currency, r.category, r.department, seen).then(steps => withCodeReviews(r.organizationId, about, steps)),
    answerRules(r.organizationId, r.amount, seen, r.requestorId),
    prisma.policyRule.findMany({ where: { organizationId: r.organizationId }, orderBy: { createdAt: "asc" } }),
    checkBudgets({ organizationId: r.organizationId, amount: r.amount, currency: r.currency, department: r.department, costCenter: r.costCenter, category: r.category, excludeRequisitionId: r.requisitionId, excludeOrderId: r.excludeOrderId }),
    prisma.supplier.findMany({ where: { organizationId: r.organizationId, id: { in: r.supplierIds } }, select: { id: true, status: true, preferred: true, riskLevel: true } }),
    prisma.contract.findMany({ where: { organizationId: r.organizationId, status: "ACTIVE", type: { not: "NDA" }, supplierId: { in: r.supplierIds }, OR: [{ endDate: null }, { endDate: { gt: new Date() } }] }, select: { supplierId: true } }),
    prisma.requisition.findMany({
      where: { organizationId: r.organizationId, requestorId: r.requestorId, status: { in: [...ACTIVE_REQ] }, ...(r.requisitionId && { id: { not: r.requisitionId } }), createdAt: { gte: new Date(Date.now() - 366 * 86_400_000) } }, // as far back as a split-purchase rule can look
      select: { id: true, ...WITH_PRICE, purchaseOrders: { select: { ...ORDERED, supplierId: true } }, category: true, createdAt: true, lineItems: { select: { supplierId: true } } },
    }),
  ]);
  const awards = await awardsFor(r.organizationId, recent), rules = saved.filter(p => p.active);
  const facts: PolicyFacts = {
    suppliers: Object.fromEntries(suppliers.map(s => [s.id, { status: s.status, preferred: s.preferred, riskLevel: s.riskLevel }])),
    contractedSupplierIds: contracts.map(c => c.supplierId!).filter(Boolean),
    // What was really ordered, and from whom. One that went out for quotes had neither a price nor a supplier of its own.
    recent: recent.map(x => ({ ...spentOn(x, awards.get(x.id)), category: x.category, supplierIds: [...x.lineItems, ...x.purchaseOrders.filter(o => o.status !== "CANCELLED")].map(l => l.supplierId).filter((y): y is string => !!y), ageDays: daysAgo(x.createdAt) })),
  };
  const decision = evaluatePolicies(rules, { amount: r.amount, currency: r.currency, category: r.category, department: r.department, requestorId: r.requestorId, supplierIds: r.supplierIds, unpriced: r.unpriced, unsourced: r.unsourced, // A review someone asked for on a code isn't skipped by approving automatically.
    exception: r.exception || own.added > 0 }, facts, own.steps, budget);
  if (ruled.blocked) decision.blocked = ruled.blocked;
  const quoteAll = decision.requireSourcing;
  // Quotes need the Sourcing module. Without it nobody could open the event, and the request would wait there for ever.
  if (!hasModule(org, "SOURCING")) {
    if (decision.requireSourcing) decision.notes = decision.notes.filter(n => !n.startsWith("Goes to competitive quotes"));
    decision.requireSourcing = false;
  } else if ((r.unpriced || r.findSupplier) && !decision.blocked) decision.requireSourcing = true;
  // Large services are agreed in writing first. A contract policy of the workspace's own, even one that's off, replaces this.
  const settled = !decision.requireSourcing && !r.unsourced && r.supplierIds.length > 0 && r.supplierIds.every(id => facts.contractedSupplierIds.includes(id));
  const contractForServices = !decision.blocked && !decision.requireContract && !settled && !saved.some(p => p.type === "REQUIRE_CONTRACT") && contractByDefault(r.services ?? 0, r.currency) && hasModule(org, "CONTRACTS");
  if (contractForServices) { decision.requireContract = true; decision.notes.push("Needs a signed contract before it's ordered, because it's a large service."); }
  // The same goes for contracts.
  if (!hasModule(org, "CONTRACTS")) { if (decision.requireContract) decision.notes = decision.notes.filter(n => !n.startsWith("Needs a signed contract")); decision.requireContract = false; }
  const flagged = decision.flags.length > 0;
  return { decision, budget, policyException: flagged, policyExceptionNote: flagged ? decision.flags.map(f => f.message).join(" ") : null, warnings: ruled.warnings, watchers: ruled.watchers, ruled: !!ruled.blocked, quoteAll, contractForServices, choice: seen.supplierChoice };
}

// ─── Sourcing that starts by itself ──────────────────────────────────────────

/**
 * A request that needs quotes becomes a sourcing event before anyone approves it, pre-filled from the
 * request (the price the requester expected becomes the internal target), with a shortlist of suppliers chosen
 * by fit, preference, rating and risk. In "Ask me first" mode it waits as a draft for Procurement to publish;
 * in the autonomous modes it publishes itself.
 */
export async function startSourcing(opts: { requisitionId: string; organizationId: string }) {
  const req = await prisma.requisition.findUnique({
    where: { id: opts.requisitionId },
    include: { lineItems: { orderBy: LINE_ORDER }, requestor: { select: { id: true, name: true, email: true } }, organization: { select: { name: true, agentAutonomy: true } } },
  });
  if (!req || req.organizationId !== opts.organizationId || req.sourcingEventId) return req?.sourcingEventId ? { id: req.sourcingEventId } : null;

  const before = settingUp(req);
  if (!before && req.status !== "APPROVED") return null; // taken back or stopped in the meantime

  const staff = await prisma.user.findMany({ where: { organizationId: opts.organizationId, role: { in: ["PROCUREMENT", "ADMIN"] }, ...signedIn }, select: { id: true, name: true, email: true, role: true }, orderBy: { role: "asc" } });
  const owner = staff.find(u => u.role === "PROCUREMENT") ?? staff[0] ?? req.requestor;
  // Where the rest already has a supplier and a price, only what doesn't is quoted on.
  const part = partQuoted(req.customFieldAnswers) !== null, lines = part ? req.lineItems.filter(needsQuote) : req.lineItems;

  // Shortlist: suppliers already on the request first, then others in the same category; never a risky one.
  const named = lines.map(l => l.supplierId).filter((x): x is string => !!x);
  const pool = await prisma.supplier.findMany({
    where: { organizationId: opts.organizationId, contactEmail: { not: null }, AND: [
        // Someone the requester named may quote while they're being onboarded. They can't be ordered from until that's done.
        { OR: [{ status: "ACTIVE" }, { status: "PENDING_APPROVAL", id: { in: named } }] },
        // Not yet risk-rated is fine; a plain NOT(in) would silently drop those rows in SQL (NULL semantics).
        { OR: [{ riskLevel: null }, { riskLevel: { notIn: ["HIGH", "CRITICAL"] } }] },
        { OR: [{ id: { in: named } }, ...(req.category ? [{ category: { contains: req.category, mode: "insensitive" as const } }] : [])] },
      ] },
    orderBy: [{ preferred: "desc" }, { rating: "desc" }], take: 12,
  });
  const shortlist = [...pool.filter(s => named.includes(s.id)), ...pool.filter(s => !named.includes(s.id))].slice(0, 4);

  const event = await withNumber("SOURCING", opts.organizationId, eventNumber => prisma.$transaction(async tx => {
    const e = await tx.sourcingEvent.create({
      data: {
        organizationId: opts.organizationId, eventNumber, title: req.title, type: "RFQ",
        description: briefFor(req), // Suppliers read this. Why it's needed stays on the request, which the sourcing page links to.
        category: req.category, currency: req.currency, deadline: new Date(Date.now() + 7 * 86_400_000), requiredDate: req.requiredDate ?? firstStart(lines), deliveryLocation: req.deliveryLocation,
        requisitionId: req.id, ownerId: owner.id,
        items: { create: lines.map((l, i) => ({ sequence: i + 1, description: l.description, quantity: l.quantity, unit: l.pricingType === "AMOUNT" ? "fixed price" : l.unit, specification: termsOf(l).join("\n") || null, targetPrice: Number(l.unitPrice) > 0 ? l.unitPrice : null })) },
        invites: { create: shortlist.map(s => ({ supplierId: s.id, name: s.name, contactName: s.contactName, email: s.contactEmail!, tokenHash: newSigningToken().tokenHash })) },
      },
    });
    await tx.requisition.update({ where: { id: req.id }, data: { sourcingEventId: e.id } });
    return e;
  }));
  await logAudit({ organizationId: opts.organizationId, userName: "Orchestrator", action: "CREATED", entity: "SOURCING", entityId: event.id, entityLabel: `${event.eventNumber} ${event.title}`, details: { fromRequisition: req.requisitionNumber, invited: shortlist.length } });

  // Publish straight away only when the org has let agents act, and only if there's a real field to invite.
  let published = false, missed = 0;
  if (req.organization.agentAutonomy !== "SUGGEST" && shortlist.length >= 2) {
    const r = await transitionEvent({ org: { id: opts.organizationId, name: req.organization.name }, profile: { id: owner.id, name: owner.name }, id: event.id, action: "publish", origin: publicBaseUrl() });
    published = r.status === 200;
    missed = ((r.json as { invites?: { emailed: boolean }[] }).invites ?? []).filter(i => !i.emailed).length;
  }
  const link = `${publicBaseUrl()}/sourcing/${event.id}`;
  const why = shortlist.length < 2 ? "There aren't enough suitable suppliers to invite yet — add some." : published ? missed ? `${missed} of the ${shortlist.length} invitations couldn't be emailed. Open the request, check the addresses under Suppliers and send them again.` : "Invitations have been sent." : "Review it and publish when you're ready.";
  await Promise.all(staff.map(u => sendEmail({ to: u.email, subject: `Sourcing started: ${req.title}`, text: `Hello ${u.name},\n\n${req.requisitionNumber} (${req.title}, ${req.currency} ${Number(req.totalAmount).toLocaleString()}) ${before ? "has been submitted" : "was approved"}, and ${part ? `${lines.length} of its ${req.lineItems.length} items ${before ? "" : "still "}need` : `it ${before ? "" : "still "}needs`} a supplier's quote${before ? " before it goes to its approvers" : ""}. A request for quotes was created with ${shortlist.length} supplier${shortlist.length === 1 ? "" : "s"} shortlisted. ${why}\n\n${link}\n\n${req.organization.name}` }).catch(() => {})));
  return { id: event.id, published, invited: shortlist.length };
}

// ─── Touchless receiving ─────────────────────────────────────────────────────

/**
 * On the delivery date, ask whoever ordered whether it arrived — with a one-click link that records the
 * receipt — instead of waiting for someone to remember to log it. Once per PO.
 */
export async function promptDeliveryConfirmations(now = new Date(), organizationId?: string, origin?: string) {
  const due = await prisma.purchaseOrder.findMany({
    where: { status: { in: ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"] }, receiptPromptedAt: null, expectedDelivery: { lte: now }, ...(organizationId && { organizationId }) },
    include: { requisition: { select: { requestorId: true } }, lineItems: { select: { itemType: true, quantity: true, receivedQty: true } }, supplier: { select: { name: true } }, organization: { select: { name: true } }, createdBy: { select: { id: true } } },
    take: 200,
  });
  let prompted = 0;
  for (const po of due) {
    const userId = po.requisition?.requestorId ?? po.createdBy.id;
    const u = await prisma.user.findFirst({ where: { id: userId, organizationId: po.organizationId, ...signedIn }, select: { id: true, name: true, email: true } });
    if (!u) continue;
    const link = `${publicBaseUrl(origin)}/receive/${signLink("receive", { p: po.id, u: u.id }, 14)}`;
    const from = po.supplier ? ` from ${po.supplier.name}` : "", work = kindOf(po.lineItems.filter(l => Number(l.receivedQty) < Number(l.quantity))) === "services";
    const r = await sendEmail({ to: u.email, subject: `${work ? "Is the work done?" : "Did it arrive?"} ${po.poNumber}${from}`, text: `Hello ${u.name},\n\n${work ? `The work on purchase order ${po.poNumber}${from} was due to be finished by now.\n\nIf it's all done,` : `Purchase order ${po.poNumber}${from} was due to be delivered by now.\n\nIf everything has arrived,`} confirm it in one click — no login needed:\n${link}\n\nIf something is missing or wrong, use the same link to say so.\n\n${po.organization.name}` });
    // A prompt that couldn't be emailed is retried tomorrow rather than marked as done.
    if (r.sent === false) continue;
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { receiptPromptedAt: now } });
    prompted++;
  }
  return { due: due.length, prompted };
}
