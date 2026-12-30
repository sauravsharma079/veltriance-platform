import { prisma } from "@/lib/prisma";

const FIELD: Record<string, "category" | "department" | "costCenter"> = { CATEGORY: "category", DEPARTMENT: "department", COST_CENTER: "costCenter" };

/**
 * What would quietly stop working if this list value were renamed or removed. Rules, policies, budgets and questions
 * find their requests by the words themselves, so a rule for "IT Hardware" no longer applies once it's called "IT".
 */
export async function usedBy(organizationId: string, type: string, label: string): Promise<string | null> {
  const field = FIELD[type];
  if (!field) return null;
  const same = (x: unknown) => typeof x === "string" && x.trim().toLowerCase() === label.trim().toLowerCase();
  const [rules, budgets, questions, policies] = await Promise.all([
    field === "costCenter" ? [] : prisma.approvalRule.findMany({ where: { organizationId, [field]: { not: null } }, select: { name: true, category: true, department: true } }),
    prisma.budget.findMany({ where: { organizationId, active: true, [field]: { not: null } }, select: { name: true, category: true, department: true, costCenter: true } }),
    field === "category" ? prisma.customField.findMany({ where: { organizationId, categories: { isEmpty: false } }, select: { name: true, categories: true } }) : [],
    field === "category" ? prisma.policyRule.findMany({ where: { organizationId }, select: { name: true, params: true } }) : [],
  ]);
  const rule = rules.find(r => same(r[field as "category"])), budget = budgets.find(b => same(b[field])), question = questions.find(q => q.categories.some(same));
  const policy = policies.find(p => { const c = (p.params as { categories?: unknown } | null)?.categories; return Array.isArray(c) && c.some(same); });
  return rule ? `the approval rule "${rule.name}"` : budget ? `the budget "${budget.name}"` : question ? `the question "${question.name}"` : policy ? `the policy "${policy.name}"` : null;
}
