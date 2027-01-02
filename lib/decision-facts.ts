import type { LicenseModule } from "@prisma/client";
import { checkBudgets, type BudgetCheck } from "@/lib/budget";
import { money, moneyShort } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { hasModule } from "@/lib/licensing";
import { agreedFor, isDirect } from "@/lib/order-approval";
import { requestBrief, type BriefFact } from "@/lib/request-brief";

type Supplier = { id: string; name: string; status: string; riskLevel: string | null };
type Req = {
  id: string; totalAmount: unknown; currency: string; department: string | null; costCenter: string | null; category: string | null;
  policyException: boolean; policyExceptionNote: string | null; requireSourcing: boolean; requireContract?: boolean; customFieldAnswers?: unknown; lineItems: { supplier: Supplier | null }[];
};

export const suppliersOn = <S extends { id: string }>(lines: { supplier: S | null }[]): S[] => [...new Map(lines.flatMap(l => (l.supplier ? [[l.supplier.id, l.supplier] as const] : []))).values()];
export const exceptionFact = (r: { policyExceptionNote: string | null }): BriefFact => ({ warn: true, text: r.policyExceptionNote || "Raised as an exception to policy." });

const budgetFacts = (checks: BudgetCheck[], currency: string): BriefFact[] => checks.map(b => ({ warn: b.verdict.status !== "OK", text: b.verdict.status === "OVER" ? `Puts the ${b.name} budget over by ${moneyShort(b.verdict.overBy, currency)}.` : `Uses the ${b.name} budget up to ${Math.round(b.verdict.pct)}% of ${moneyShort(b.verdict.amount, currency)}.` }));

/** What someone should know before deciding a request. The request page and My approvals show the same list. */
export async function decisionFacts(req: Req, org: { id: string; licensedModules: LicenseModule[]; licenseExpiresAt: Date | null }): Promise<BriefFact[]> {
  const [budgets, brief] = await Promise.all([
    // What approving would do to the budget (this request isn't counted twice).
    checkBudgets({ organizationId: org.id, amount: Number(req.totalAmount), currency: req.currency, department: req.department, costCenter: req.costCenter, category: req.category, excludeRequisitionId: req.id }),
    hasModule(org, "AGENTS") ? requestBrief(req.id, org.id) : [],
  ]);
  return [
    ...(req.policyException ? [exceptionFact(req)] : []),
    ...(isDirect(req.customFieldAnswers) ? [{ warn: false, text: "Procurement has already written the order. It's only waiting for this approval." }] : []),
    ...budgetFacts(budgets.checks, req.currency),
    ...suppliersOn(req.lineItems).filter(s => s.riskLevel === "HIGH" || s.riskLevel === "CRITICAL" || s.status !== "ACTIVE").map(s => ({ warn: true, text: s.status !== "ACTIVE" ? `${s.name} isn't an approved supplier yet. The order waits until they are.` : `${s.name} is rated ${s.riskLevel!.toLowerCase()} risk.` })),
    ...(req.requireSourcing ? [{ warn: false, text: "Suppliers will be asked to quote before anything is ordered." }] : []),
    ...(req.requireContract ? [{ warn: false, text: "A contract has to be signed before anything is ordered." }] : []),
    ...brief,
  ];
}

/** What someone should know before agreeing to an order that costs more than was approved. */
export async function higherOrderFacts(po: { id: string; totalAmount: unknown; approvedTotal?: unknown; currency: string; requisition: { id: string; customFieldAnswers?: unknown; totalAmount: unknown; currency: string; department: string | null; costCenter: string | null; category: string | null } | null }, organizationId: string): Promise<BriefFact[]> {
  const r = po.requisition, total = Number(po.totalAmount);
  if (!r) return [];
  const [event, budgets] = await Promise.all([
    prisma.sourcingEvent.findFirst({ where: { organizationId, awardedPoId: po.id }, select: { awardReason: true, awardedInviteId: true, invites: { where: { status: "SUBMITTED" }, select: { id: true, bid: { select: { totalAmount: true } } } } } }),
    checkBudgets({ organizationId, amount: total, currency: po.currency, department: r.department, costCenter: r.costCenter, category: r.category, excludeRequisitionId: r.id }),
  ]);
  const bids = (event?.invites ?? []).filter(i => i.bid).map(i => ({ id: i.id, total: Number(i.bid!.totalAmount) })), won = bids.find(b => b.id === event?.awardedInviteId), lower = won ? bids.filter(b => b.total < won.total) : [];
  const approved = agreedFor(po);
  return [
    { warn: true, text: po.currency !== r.currency ? `It was approved in ${r.currency}, and this order is in ${po.currency}.` : approved === 0 ? "The request was approved before anyone knew the price." : `${money(total - approved, po.currency)} more than was approved.` },
    ...(won ? [bids.length === 1 ? { warn: true, text: "Only one supplier quoted." } : lower.length ? { warn: true, text: `${lower.length} of ${bids.length} quotes were lower. The lowest was ${money(Math.min(...lower.map(b => b.total)), po.currency)}.` } : { warn: false, text: `The lowest of ${bids.length} quotes.` }] : []),
    ...(event?.awardReason ? [{ warn: false, text: `Why they were chosen: ${event.awardReason}` }] : []),
    ...budgetFacts(budgets.checks, po.currency),
  ];
}
