import { z } from "zod";
import { ApprovalStepType } from "@prisma/client";
import type { ApprovalStepDef } from "@/lib/approval-matrix";
import type { BudgetCheckResult } from "@/lib/budget";
import { money } from "@/lib/format";
import { ASKED } from "@/lib/policy-words";

// The policy engine decides, at the moment a request is submitted, how it should travel: which approvals it
// needs, whether it can skip them, and whether it should go to competitive quotes instead of straight to a PO.
// It is rules, not a model: the same request always gets the same answer, and every outcome carries the reason
// in plain words for the approver and the audit trail.

const lc = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const inList = (list: string[] | undefined, v: string | null) => !list || list.length === 0 || (!!v && list.some(x => lc(x) === lc(v)));

const amount = z.number().positive("Enter an amount above zero").max(1e13, "That amount is too large");
// Amounts are never converted, so a rule says which currency it means. Requests in another one are left to people.
const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR").optional();
const categories = z.array(z.string().trim().min(1).max(200)).max(100);

/** What each kind of rule needs. The wording is in lib/policy-words.ts. */
export const RULE_TYPES = {
  AUTO_APPROVE: z.object({ maxAmount: amount, currency, requirePreferredSupplier: z.boolean().default(true), categories: categories.default([]) }),
  REQUIRE_SOURCING: z.object({ minAmount: amount, currency, categories: categories.default([]), exemptIfContracted: z.boolean().default(true) }),
  SPLIT_ORDER: z.object({ thresholdAmount: amount, currency, windowDays: z.number().int("Use a whole number of days").min(1, "Use at least 1 day").max(365, "Use at most 365 days").default(30) }),
  REQUIRE_CONTRACT: z.object({ minAmount: amount, currency, categories: categories.default([]) }),
  CATEGORY_STEP: z.object({ categories: categories.min(1, "Choose at least one category"), stepType: z.enum(["PROCUREMENT", "FINANCE", "DIRECTOR"]) }),
} as const;
export type RuleType = keyof typeof RULE_TYPES;

export type PolicyRuleRow = { id: string; type: string; name: string; params: unknown };
export type RequestFacts = { amount: number; currency: string; category: string | null; department: string | null; requestorId: string; supplierIds: string[]; /** Something on it has no price yet, so its total can't be trusted. */ unpriced?: boolean; /** Some item has no supplier yet. */ unsourced?: boolean; /** The requester said it breaks policy. */ exception?: boolean };
export type PolicyFacts = {
  suppliers: Record<string, { status: string; preferred: boolean; riskLevel?: string | null }>;
  contractedSupplierIds: string[];
  /** The requester's other live requests inside the look-back window. */
  recent: { amount: number; /** What it was approved for, when it has since come to more. */ asked?: number; currency?: string; category: string | null; supplierIds: string[]; ageDays: number }[];
};
export type PolicyDecision = {
  steps: ApprovalStepDef[]; autoApproved: boolean; requireSourcing: boolean; /** Nothing is ordered until the supplier has a signed contract. */ requireContract: boolean; blocked: string | null;
  flags: { code: string; message: string }[]; notes: string[];
};

function addStep(steps: ApprovalStepDef[], type: ApprovalStepType, label: string) {
  if (steps.some(s => s.stepType === type)) return false;
  steps.push({ stepType: type, stepLabel: label, sequence: Math.max(0, ...steps.map(s => s.sequence)) + 1, assignedUserId: null, approverUserIds: [], approverMode: "ANY" });
  return true;
}

/** Pure. `baseSteps` is what the normal approval matrix produced; the policy engine adjusts it. */
export function evaluatePolicies(rules: PolicyRuleRow[], req: RequestFacts, facts: PolicyFacts, baseSteps: ApprovalStepDef[], budget: BudgetCheckResult | null): PolicyDecision {
  const d: PolicyDecision = { steps: baseSteps.map(s => ({ ...s })), autoApproved: false, requireSourcing: false, requireContract: false, blocked: null, flags: [], notes: [] };
  let touched = false; // a rule added an approval or raised a flag, so this request can't be waved through

  // Malformed rule parameters are skipped rather than crashing every submission.
  const parsed = rules.flatMap(r => {
    const def = RULE_TYPES[r.type as RuleType];
    if (!def) return [];
    const p = def.safeParse(r.params);
    if (p.success && "currency" in p.data && p.data.currency && p.data.currency !== req.currency) return [];
    return p.success ? [{ rule: r, type: r.type as RuleType, p: p.data as Record<string, unknown> }] : [];
  });

  // 1. Categories that always need a particular approver.
  for (const { rule, type, p } of parsed) if (type === "CATEGORY_STEP" && inList(p.categories as string[], req.category)) {
    touched = true; // even when that approval was there already, or approving automatically would remove it
    if (addStep(d.steps, p.stepType as ApprovalStepType, `Policy: ${rule.name}`)) { d.notes.push(`${req.category} spend needs approval from ${ASKED[p.stepType as keyof typeof ASKED]} (${rule.name}).`); }
  }

  // 2. Split purchases: small now, but together with recent ones it would have crossed the threshold.
  for (const { type, p } of parsed) if (type === "SPLIT_ORDER") {
    const threshold = p.thresholdAmount as number, window = p.windowDays as number;
    const related = facts.recent.filter(x => x.ageDays <= window && x.amount > 0 && (x.asked ?? x.amount) < threshold && (x.currency ?? req.currency) === req.currency && ((!!lc(x.category) && lc(x.category) === lc(req.category)) || x.supplierIds.some(s => req.supplierIds.includes(s))));
    const total = related.reduce((s, x) => s + x.amount, 0) + req.amount;
    if (req.amount < threshold && related.length > 0 && total >= threshold) {
      const m = `Looks like a split purchase: ${related.length} other request${related.length > 1 ? "s" : ""} from the same requester in the last ${window} days ${related.length > 1 ? "bring" : "brings"} the total to ${money(total, req.currency)}, over the ${money(threshold, req.currency)} limit.`;
      d.flags.push({ code: "SPLIT_ORDER", message: m });
      addStep(d.steps, ApprovalStepType.PROCUREMENT, "Policy: possible split purchase");
      touched = true;
    }
  }

  // Nobody can wave through an amount nobody knows.
  if (req.unpriced) {
    touched = true;
    addStep(d.steps, ApprovalStepType.PROCUREMENT, "Confirm the price");
    d.notes.push("There's no price on everything yet, so Procurement confirms it before anything is ordered.");
  }

  // 3. Budget.
  if (budget) {
    if (budget.blocking) {
      const v = budget.blocking.verdict;
      d.blocked = `This would take "${budget.blocking.name}" over budget by ${money(v.overBy, req.currency)} (only ${money(v.remaining, req.currency)} is left). Ask an Admin to raise the budget, or reduce the request.`;
    } else if (budget.over.length > 0) {
      const b = budget.over[0];
      d.flags.push({ code: "BUDGET_OVER", message: `Over budget: "${b.name}" would be exceeded by ${money(b.verdict.overBy, req.currency)}.` });
      addStep(d.steps, ApprovalStepType.FINANCE, "Policy: over budget"); touched = true;
    } else if (budget.warn.length > 0) {
      const b = budget.warn[0];
      d.notes.push(`Budget "${b.name}" would be ${Math.round(b.verdict.pct)}% used (${money(b.verdict.remaining - req.amount, req.currency)} left after this).`);
    }
  }

  // Asking for an exception is asking a person, and so is leaving out who to buy from.
  if (req.exception || req.unsourced) touched = true;

  // 4. Auto-approve: only for a clean request — nothing flagged and no approval added by the rules above.
  if (!d.blocked && !touched) {
    for (const { p, type, rule } of parsed) if (type === "AUTO_APPROVE") {
      if (req.amount > (p.maxAmount as number) || !inList(p.categories as string[], req.category) || req.supplierIds.length === 0) continue;
      const trusted = req.supplierIds.every(id => { const s = facts.suppliers[id]; return s?.status === "ACTIVE" && s.riskLevel !== "HIGH" && s.riskLevel !== "CRITICAL" && (!p.requirePreferredSupplier || s.preferred); });
      if (!trusted) continue;
      d.steps = []; d.autoApproved = true;
      d.notes.push(`Approved automatically by policy "${rule.name}": ${money(req.amount, req.currency)} is within the ${money(p.maxAmount as number, req.currency)} limit and the supplier is ${p.requirePreferredSupplier ? "preferred" : "approved"}.`);
      break;
    }
  }

  // 5. Competitive quotes instead of an immediate PO.
  if (!d.blocked) for (const { rule, type, p } of parsed) if (type === "REQUIRE_SOURCING") {
    if (req.amount < (p.minAmount as number) || !inList(p.categories as string[], req.category)) continue;
    const covered = p.exemptIfContracted && req.supplierIds.length > 0 && req.supplierIds.every(id => facts.contractedSupplierIds.includes(id));
    if (covered) { d.notes.push(`Above the quote threshold, but the supplier is under an active contract (${rule.name}), so it goes straight to an order.`); continue; }
    d.requireSourcing = true;
    d.notes.push(`Goes to competitive quotes after approval: ${money(req.amount, req.currency)} reaches the ${money(p.minAmount as number, req.currency)} limit (${rule.name}).`);
    break;
  }

  // 6. A signed contract before anything is ordered. A supplier who already has one is covered by it.
  if (!d.blocked) for (const { rule, type, p } of parsed) if (type === "REQUIRE_CONTRACT") {
    if (req.amount < (p.minAmount as number) || !inList(p.categories as string[], req.category)) continue;
    if (!d.requireSourcing && req.supplierIds.length > 0 && !req.unsourced && req.supplierIds.every(id => facts.contractedSupplierIds.includes(id))) { d.notes.push(`Already covered by the supplier's active contract (${rule.name}).`); continue; }
    d.requireContract = true;
    d.notes.push(`Needs a signed contract before it's ordered: ${money(req.amount, req.currency)} reaches the ${money(p.minAmount as number, req.currency)} limit (${rule.name}).`);
    break;
  }
  return d;
}
