import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { checklistFor } from "@/lib/onboarding";
import { sendLink } from "@/lib/agents/definitions/supplier-invitations";
import { defineTool, type AgentDef } from "@/lib/agents/runtime";

const AGENT_NAME = "Onboarding Agent";
const daysAgo = (d: Date | null) => (d ? Math.floor((Date.now() - d.getTime()) / 86_400_000) : null);

/** Suppliers who have finished and need advice written, plus those only a person can move on. Invitations are the other agent's job. */
async function findCases(organizationId: string) {
  const suppliers = await prisma.supplier.findMany({ where: { organizationId, status: "PENDING_APPROVAL", portalSubmittedAt: { not: null } }, orderBy: { createdAt: "asc" }, take: 25, select: { id: true } });
  const cases = [];
  for (const { id } of suppliers) {
    const d = await checklistFor(id);
    if (!d) continue;
    const s = d.supplier, rec = s.onboardingRecommendation as { at?: string } | null;
    if (!d.checklist.readyForReview || (rec?.at && new Date(rec.at) >= s.portalSubmittedAt!)) continue;
    const domains = ((s.riskBreakdown as { domains?: { domain: string; score: number; rationale: string[] }[] } | null)?.domains ?? []).filter(x => x.score >= 40).map(x => `${x.domain} (${x.score}): ${x.rationale.join(" ")}`);
    cases.push({
      supplierId: s.id, name: s.name, country: s.country, category: s.category, daysInOnboarding: daysAgo(s.createdAt),
      checklistPercent: d.checklist.percent, stillMissing: d.checklist.missing.map(m => `${m.label}${m.status === "invalid" ? ` (${m.detail ?? "invalid"})` : ""}`),
      riskLevel: s.riskLevel, riskScore: s.riskScore, riskConcerns: domains, whatToDo: "write_recommendation",
    });
  }
  return { count: cases.length, cases };
}

const listCases = defineTool({
  name: "list_onboarding_cases",
  description: "Lists new suppliers who have finished their onboarding and need a recommendation written, with each one's checklist, risk level and risk reasons.",
  risk: "read",
  input: z.object({}),
  async run(ctx) { return findCases(ctx.organizationId); },
});

const saveRecommendation = defineTool({
  name: "save_onboarding_recommendation",
  description: "Records your recommendation on a vendor who has submitted a complete onboarding, for the human approver to see. You recommend only — you cannot approve or reject. 'approve' is only accepted when the checklist is complete and risk is LOW or MEDIUM.",
  risk: "write", gate: "free",
  input: z.object({
    supplierId: z.string().min(1),
    decision: z.enum(["approve", "request_changes", "investigate"]),
    reasoning: z.string().min(40).max(1200),
  }),
  execInput: z.object({ supplierId: z.string().min(1), decision: z.enum(["approve", "request_changes", "investigate"]), reasoning: z.string().min(40).max(1200), supplierName: z.string().optional() }),
  async prepare(ctx, input) {
    const s = await prisma.supplier.findFirst({ where: { id: input.supplierId, organizationId: ctx.organizationId }, select: { name: true } });
    if (!s) throw new Error("Supplier not found");
    return { ...input, supplierName: s.name };
  },
  async run(ctx, input) {
    const d = await checklistFor(input.supplierId);
    if (!d || d.supplier.organizationId !== ctx.organizationId) throw new Error("Supplier not found");
    const s = d.supplier;
    if (s.status !== "PENDING_APPROVAL") throw new Error(`${s.name} isn't awaiting onboarding`);
    if (!s.portalSubmittedAt) throw new Error(`${s.name} hasn't submitted their onboarding yet`);
    if (input.decision === "approve") {
      if (!d.checklist.readyForReview) throw new Error("Can't recommend approval while items are missing or invalid");
      if (s.riskLevel === "HIGH" || s.riskLevel === "CRITICAL") throw new Error(`Can't recommend approval at ${s.riskLevel} risk — recommend 'investigate'`);
    }
    await prisma.supplier.update({ where: { id: s.id }, data: { onboardingRecommendation: { decision: input.decision, reasoning: input.reasoning, at: new Date().toISOString(), by: AGENT_NAME, riskLevel: s.riskLevel, riskScore: s.riskScore, checklistPercent: d.checklist.percent } } });
    await logAudit({ organizationId: ctx.organizationId, userName: AGENT_NAME, action: "UPDATED", entity: "SUPPLIER", entityId: s.id, entityLabel: s.name, details: { recommendation: input.decision } });
    return { supplier: s.name, decision: input.decision };
  },
});

export const onboardingAgent: AgentDef = {
  key: "onboarding-agent",
  title: "Supplier Onboarding Agent",
  description: "When a new supplier has filled in everything, it weighs up their details and risk and advises whether to approve them. A person approves.",
  module: "SUPPLIER_RISK",
  schedule: "daily", stage: "supplier", starts: "When a supplier finishes onboarding, and every day",
  hasWork: async organizationId => (await findCases(organizationId)).count > 0,
  maxSteps: 16,
  timeBudgetMs: 90_000,
  instructions: `You advise on new suppliers who have finished their onboarding. Call list_onboarding_cases, then call save_onboarding_recommendation once for each supplier listed. A person makes the final approval; you write the advice they use.
- approve only if the checklist is complete and risk is LOW or MEDIUM; investigate if risk is HIGH/CRITICAL or the concerns are serious; request_changes if information looks inconsistent or thin.
- In your reasoning cite the checklist and the specific risk concerns, in plain language a busy approver can act on.
Never invent facts, and never claim to have approved anyone: you cannot approve. Handle every supplier once, then finish with a short summary.`,
  // Models like to handle the first few and leave the rest.
  async remainingWork(ctx) {
    const { cases } = await findCases(ctx.organizationId);
    return cases.length ? `You are not finished. These suppliers still need a recommendation, and writing it is your task: ${cases.map(c => `${c.name} (supplierId ${c.supplierId})`).join("; ")}. Call save_onboarding_recommendation for each one, then finish.` : null;
  },
  kickoff: () => "Write the advice for each supplier who has finished onboarding.",
  // Sending links has its own agent now. Kept here, out of the model's sight, for ones queued before that and still waiting for an answer.
  tools: [listCases, saveRecommendation, { ...sendLink, hidden: true }],
};
