import type { LicenseModule } from "@prisma/client";
import { checkBudgets } from "@/lib/budget";
import { moneyShort } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { isDirect } from "@/lib/order-approval";
import { requestBrief, type BriefFact } from "@/lib/request-brief";

type Supplier = { id: string; name: string; status: string; riskLevel: string | null };
type Req = {
  id: string; totalAmount: unknown; currency: string; department: string | null; costCenter: string | null; category: string | null;
  policyException: boolean; policyExceptionNote: string | null; requireSourcing: boolean; customFieldAnswers?: unknown; lineItems: { supplier: Supplier | null }[];
};

export const suppliersOn = <S extends { id: string }>(lines: { supplier: S | null }[]): S[] => [...new Map(lines.flatMap(l => (l.supplier ? [[l.supplier.id, l.supplier] as const] : []))).values()];
export const exceptionFact = (r: { policyExceptionNote: string | null }): BriefFact => ({ warn: true, text: r.policyExceptionNote || "Raised as an exception to policy." });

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
    ...budgets.checks.map(b => ({ warn: b.verdict.status !== "OK", text: b.verdict.status === "OVER" ? `Puts the ${b.name} budget over by ${moneyShort(b.verdict.overBy, req.currency)}.` : `Uses the ${b.name} budget up to ${Math.round(b.verdict.pct)}% of ${moneyShort(b.verdict.amount, req.currency)}.` })),
    ...suppliersOn(req.lineItems).filter(s => s.riskLevel === "HIGH" || s.riskLevel === "CRITICAL" || s.status !== "ACTIVE").map(s => ({ warn: true, text: s.status !== "ACTIVE" ? `${s.name} isn't an approved supplier yet. The order waits until they are.` : `${s.name} is rated ${s.riskLevel!.toLowerCase()} risk.` })),
    ...(req.requireSourcing ? [{ warn: false, text: "Suppliers will be asked to quote before anything is ordered." }] : []),
    ...brief,
  ];
}
