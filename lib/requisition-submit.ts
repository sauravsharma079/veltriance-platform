import { Prisma, RequisitionStatus, type Requisition } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { codesOf, fromText, workOut, type Coded, type Codes } from "@/lib/account-codes";
import { chartsFor, codeColumns, usualCoding } from "@/lib/account-codes-server";
import { logAudit } from "@/lib/audit";
import { needsSettling } from "@/lib/before-approval";
import { settleFirst } from "@/lib/request-ready";
import { approvalRows, currentManager, statusAt } from "@/lib/approval-matrix";
import { FIND_SUPPLIER, isPrivateKey, newSupplierOn, unanswered, type Answers } from "@/lib/intake/answers";
import { questionsFor } from "@/lib/intake/questions";
import { newSupplierProblem, refusal } from "@/lib/intake/supplier";
import { afterSubmit } from "@/lib/intake/submission";
import { planRequisition } from "@/lib/orchestrator";
import { FLAGGED, keptOn } from "@/lib/part-quotes";
import { registerNewVendor } from "@/lib/vendors";
import { settle, sitesOf } from "@/lib/supplier-sites-server";
import { LINE_ORDER } from "@/lib/lines";

export type SubmitResult = { status: number; json: unknown };

/**
 * Moves a DRAFT requisition into the approval chain (or straight on, if policy approves it outright).
 * Shared by the in-app submit button and the one-click confirmation links sent to email/Slack requesters.
 * The claim on status DRAFT is atomic, so a double click or a replayed link submits it once.
 */
export async function submitDraft(opts: {
  requisition: Requisition; organizationId: string; origin?: string;
  via?: string; // the connected system that submitted it on the requester's behalf
  actor: { id: string; name: string; role: string; managerId: string | null };
}): Promise<SubmitResult> {
  const { requisition, actor, organizationId } = opts;
  const id = requisition.id, no = (error: string, status = 422, code?: string) => ({ status, json: { error, ...(code && { code }) } });
  if (requisition.status !== "DRAFT") return no("Only draft requisitions can be submitted");

  const [lines, requester, questions] = await Promise.all([
    prisma.requisitionLineItem.findMany({ where: { requisitionId: id }, select: { id: true, description: true, itemType: true, lineTotal: true, taxAmount: true, costCenter: true, glCoaId: true, glCoding: true, glAccount: true, supplier: { select: { id: true, name: true, status: true } } } }),
    // It may be Procurement pressing the button, but it's the requester's manager who approves.
    prisma.user.findUniqueOrThrow({ where: { id: requisition.requestorId }, select: { managerId: true, name: true } }),
    questionsFor(organizationId, requisition.category),
  ]);
  if (lines.length === 0) return no("There's nothing on this request yet");
  const barred = lines.find(l => l.supplier?.status === "BLOCKED" || l.supplier?.status === "INACTIVE")?.supplier;
  if (barred) return no(refusal(barred));
  const open = unanswered(questions, requisition.customFieldAnswers as Answers | null);
  if (open.length) return no(`This category needs an answer to: ${open.map(q => q.name).join(", ")}. Open the request, choose Change it first, and answer there.`, 422, "QUESTIONS");
  const added = newSupplierOn(requisition.customFieldAnswers), wrong = await newSupplierProblem(organizationId, added?.email);
  if (wrong) return no(wrong);

  // A message to the assistant says who it's for or asks for someone to be found. A draft made any other way may say neither.
  const nobody = lines.find(l => !l.supplier), finds = (requisition.customFieldAnswers as Record<string, unknown> | null)?.[FIND_SUPPLIER] === true;
  if (nobody && !added && !finds) return no(`Choose a supplier${lines.length > 1 ? ` for "${nobody.description}"` : ""} first, or ask Procurement to find one. Open the request and choose Change it first.`, 422, "SUPPLIER");

  const coded = await codesForDraft(organizationId, requisition, lines);
  const plan = await planRequisition({
    findSupplier: !!nobody && !added, costCenters: lines.map(l => l.costCenter), kinds: [...new Set(lines.map(l => l.itemType))], services: lines.reduce((s, l) => s + (l.itemType === "SERVICES" ? Number(l.lineTotal) + Number(l.taxAmount ?? 0) : 0), 0), priority: requisition.priority, booked: [coded.whole, ...coded.lines],
    organizationId, requestorId: requisition.requestorId, amount: Number(requisition.totalAmount), currency: requisition.currency,
    category: requisition.category, department: requisition.department, costCenter: requisition.costCenter, requisitionId: id, unpriced: lines.some(l => Number(l.lineTotal) <= 0),
    unsourced: lines.some(l => !l.supplier), exception: requisition.policyException,
    supplierIds: [...new Set([...lines.flatMap(l => (l.supplier ? [l.supplier.id] : [])), ...(added ? [`new:${added.name}`] : [])])],
  });
  if (plan.decision.blocked) return no(plan.decision.blocked, 422, plan.ruled ? "RULE_BLOCKED" : "BUDGET_BLOCKED");
  const approvalSteps = plan.decision.steps;
  const managerId = await currentManager(requester.managerId), rows = approvalRows(approvalSteps, managerId, requisition.requestorId);
  // Quotes and an approved supplier come first. Until then there are no approvals on it, so nobody can be asked too early.
  const first = needsSettling({ requireSourcing: plan.decision.requireSourcing, newSuppliers: (added ? 1 : 0) + lines.filter(l => l.supplier?.status === "PENDING_APPROVAL").length });
  const newStatus = first ? "SUBMITTED" : statusAt(approvalSteps), settles = first ? await settleFirst({ organizationId, rows, choice: plan.choice, requester: { id: requisition.requestorId, name: requester.name } }) : {};

  const claimed = await prisma.requisition.updateMany({ where: { id, status: "DRAFT" }, data: { status: newStatus, submittedAt: new Date() } });
  if (claimed.count === 0) return no("This request was just submitted", 409);
  if (added) {
    const v = await registerNewVendor({ organizationId, actor: { id: requisition.requestorId, name: actor.name }, name: added.name, email: added.email, category: requisition.category, source: `asked for in ${requisition.requisitionNumber}` });
    await prisma.requisitionLineItem.updateMany({ where: { requisitionId: id, supplierId: null }, data: { supplierId: v.supplier.id } });
  }
  // What was kept beside the answers was for getting it here. What matters from now on is worked out afresh.
  const given = Object.fromEntries(Object.entries((requisition.customFieldAnswers ?? {}) as Record<string, Prisma.InputJsonValue>).filter(([k]) => !isPrivateKey(k)));
  const answers = { ...given, ...keptOn(plan, lines.map(l => ({ lineTotal: l.lineTotal, taxAmount: l.taxAmount, chosen: !!l.supplier || !!added }))), ...(plan.policyException && { [FLAGGED]: { own: requisition.policyException, said: requisition.policyExceptionNote } }), ...settles } as Prisma.InputJsonObject;
  const updated = await prisma.requisition.update({
    where: { id },
    data: {
      requireSourcing: plan.decision.requireSourcing, requireContract: plan.decision.requireContract, customFieldAnswers: answers,
      ...(plan.policyException && { policyException: true, policyExceptionNote: [requisition.policyExceptionNote, requisition.policyExceptionNote?.includes(plan.policyExceptionNote ?? "") ? null : plan.policyExceptionNote].filter(Boolean).join(" ") }),
      ...(!first && { approvalSteps: { create: rows } }),
      ...(plan.watchers.length && { watchers: { create: plan.watchers } }),
    },
    include: { lineItems: { orderBy: LINE_ORDER }, approvalSteps: true },
  });
  await placeDraft(organizationId, requisition).catch(e => console.error("[submit] supplier's site not filled in:", e));
  await saveCodes(requisition.id, coded).catch(e => console.error("[submit] account code not filled in:", e));
  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "SUBMITTED", entity: "REQUISITION", entityId: id, entityLabel: requisition.requisitionNumber, details: { status: updated.status, ...(opts.via && { via: opts.via }), ...(added && { newSuppliers: [added.name] }) } });
  await afterSubmit({ requisitionId: id, number: requisition.requisitionNumber, organizationId, actor, plan, first, origin: opts.origin });
  return { status: 200, json: { requisition: updated, policy: { first, autoApproved: plan.decision.autoApproved, requireSourcing: plan.decision.requireSourcing, flags: plan.decision.flags, notes: plan.decision.notes } } };
}

/** The same for which of a supplier's sites it goes to, when they have several. */
async function placeDraft(organizationId: string, r: Requisition) {
  const lines = await prisma.requisitionLineItem.findMany({ where: { requisitionId: r.id, supplierId: { not: null } }, select: { id: true, supplierId: true, siteId: true } }), places = await sitesOf(organizationId, lines.map(l => l.supplierId!));
  for (const l of lines) { const site = settle(places, l.supplierId, l.siteId, r.deliveryLocation); if (site && site.id !== l.siteId) await prisma.requisitionLineItem.update({ where: { id: l.id }, data: { siteId: site.id } }); }
}

type DraftCodes = { whole: { chartId: string | null; codes: Codes }; lines: { id: string; chartId: string | null; codes: Codes }[] };
/** A request sent by email, Slack, an upload or a catalogue gets the account code that can be worked out. Nobody was there to ask for the rest, so Procurement adds it on the request. */
async function codesForDraft(organizationId: string, r: Requisition, lines: (Coded & { id: string; costCenter: string | null })[]): Promise<DraftCodes> {
  const charts = await chartsFor(organizationId);
  if (charts.length === 0) return { whole: { chartId: null, codes: {} }, lines: [] };
  const known = { costCentre: r.costCenter, category: r.category, currency: r.currency, usual: await usualCoding(organizationId, charts, r.category) };
  const all = workOut(charts, { ...known, chartId: r.chartOfAccountId, codes: codesOf({ glCoding: r.glCoding }) });
  return {
    whole: { chartId: all.chart?.id ?? null, codes: all.codes },
    lines: lines.map(l => {
      const typed = codesOf(l) ?? (all.chart && fromText(all.chart, l.glAccount)), w = typed ? workOut(charts, { ...known, chartId: l.glCoaId ?? all.chart?.id, codes: typed, costCentre: l.costCenter ?? r.costCenter }) : all;
      return { id: l.id, chartId: w.chart?.id ?? null, codes: w.codes };
    }),
  };
}
async function saveCodes(requisitionId: string, c: DraftCodes) {
  if (c.whole.chartId && Object.keys(c.whole.codes).length) await prisma.requisition.update({ where: { id: requisitionId }, data: { chartOfAccountId: c.whole.chartId, glCoding: c.whole.codes } });
  for (const l of c.lines) { const data = codeColumns(l.chartId, l.codes); if (Object.keys(data).length) await prisma.requisitionLineItem.update({ where: { id: l.id }, data }); }
}
