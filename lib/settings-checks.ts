import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readReviewers } from "@/lib/code-reviewers";
import { codeValue, readConditions, type Condition } from "@/lib/rule-conditions";

type Field = "category" | "department" | "costCenter";
const FIELD: Record<string, Field> = { CATEGORY: "category", DEPARTMENT: "department", COST_CENTER: "costCenter" };
type Value = { type: string; code: string; label: string };
const like = (x: unknown, y: string) => typeof x === "string" && x.trim().toLowerCase() === y.trim().toLowerCase();

/** Where a list's codes are part of an account code: the chart, and the place in it. */
const placesOf = (organizationId: string, type: string) => prisma.coaSegment.findMany({ where: { linkedLookupType: type, chartOfAccount: { organizationId } }, select: { chartOfAccountId: true, position: true } });
type Ruled = { name: string; conditions: unknown };
/** Codes inside a chart's condition are the same as codes in a condition of their own. */
const asCodes = (c: Condition): Condition => ({ field: "code", not: c.not, values: c.codes ?? [] });
const ruleWith = <R extends Ruled>(rules: R[], hit: (c: Condition, value: string) => boolean) => rules.find(r => readConditions(r.conditions)?.some(c => c.values.some(v => hit(c, v)) || !!c.codes?.some(v => hit(asCodes(c), v))));

/**
 * What would quietly stop working if this list value were taken away. Rules, policies, budgets and questions find their
 * requests by the words themselves, so a rule for "IT Hardware" never applies again once nobody can choose it.
 */
export async function usedBy(organizationId: string, v: Value): Promise<string | null> {
  const field = FIELD[v.type], same = (x: unknown) => like(x, v.label);
  const [rules, budgets, questions, policies, places] = await Promise.all([
    prisma.approvalRule.findMany({ where: { organizationId }, select: { name: true, category: true, department: true, conditions: true } }),
    field ? prisma.budget.findMany({ where: { organizationId, active: true, [field]: { not: null } }, select: { name: true, category: true, department: true, costCenter: true } }) : [],
    field === "category" ? prisma.customField.findMany({ where: { organizationId, categories: { isEmpty: false } }, select: { name: true, categories: true } }) : [],
    field === "category" ? prisma.policyRule.findMany({ where: { organizationId }, select: { name: true, params: true } }) : [],
    placesOf(organizationId, v.type),
  ]);
  const asCode = new Set(places.map(p => codeValue(p.chartOfAccountId, p.position, v.code)));
  const rule = (field === "category" || field === "department" ? rules.find(r => same(r[field])) : undefined) ?? ruleWith(rules, (c, x) => (c.field === field && same(x)) || (c.field === "code" && asCode.has(x)));
  const budget = field && budgets.find(b => same(b[field])), question = questions.find(q => q.categories.some(same));
  const policy = policies.find(p => { const c = (p.params as { categories?: unknown } | null)?.categories; return Array.isArray(c) && c.some(same); });
  return rule ? `the rule "${rule.name}"` : budget ? `the budget "${budget.name}"` : question ? `the question "${question.name}"` : policy ? `the policy "${policy.name}"` : null;
}

/**
 * Carries a new name or code to everything that refers to the old one, so nothing stops working. Requests take the new name
 * too: budgets add up what was spent by that name. The codes they were booked with stay, because accounts have them.
 */
export async function carryRename(tx: Prisma.TransactionClient, organizationId: string, from: Value, to: { code: string; label: string }) {
  const field = FIELD[from.type], same = (x: unknown) => like(x, from.label), renamed = from.label !== to.label, org = { organizationId }, was = { equals: from.label, mode: "insensitive" as const };
  const places = from.code === to.code ? [] : await tx.coaSegment.findMany({ where: { linkedLookupType: from.type, chartOfAccount: org }, select: { chartOfAccountId: true, position: true } });
  const codes = new Map(places.map(p => [codeValue(p.chartOfAccountId, p.position, from.code), codeValue(p.chartOfAccountId, p.position, to.code)]));
  if (codes.size || (field && renamed)) await reword(tx, organizationId, (c, v) => (c.field === "code" ? codes.get(v) : field && renamed && c.field === field && same(v) ? to.label : undefined));
  if (!field || !renamed) return;
  const set = { [field]: to.label }, where = { ...org, [field]: was };
  await tx.budget.updateMany({ where, data: set });
  await tx.requisition.updateMany({ where, data: set });
  if (field !== "department") await tx.requisitionLineItem.updateMany({ where: { requisition: org, [field]: was }, data: set });
  if (field !== "category") await tx.user.updateMany({ where, data: set });
  if (field !== "costCenter") await tx.approvalRule.updateMany({ where, data: set });
  if (field !== "department") await tx.supplier.updateMany({ where, data: set });
  if (field !== "category") return;
  await tx.catalogItem.updateMany({ where: { catalog: org, category: was }, data: set });
  await tx.sourcingEvent.updateMany({ where, data: set });
  for (const q of await tx.customField.findMany({ where: { ...org, categories: { isEmpty: false } }, select: { id: true, categories: true } })) if (q.categories.some(same)) await tx.customField.update({ where: { id: q.id }, data: { categories: q.categories.map(c => (same(c) ? to.label : c)) } });
  for (const p of await tx.policyRule.findMany({ where: org, select: { id: true, params: true } })) {
    const params = p.params as { categories?: unknown } | null, list = params?.categories;
    if (Array.isArray(list) && list.some(same)) await tx.policyRule.update({ where: { id: p.id }, data: { params: { ...params, categories: list.map(c => (same(c) ? to.label : c)) } as Prisma.InputJsonValue } });
  }
}

/** Rewrites values in the conditions of rules. */
export async function reword(tx: Prisma.TransactionClient, organizationId: string, next: (c: Condition, value: string) => string | undefined) {
  for (const r of await tx.approvalRule.findMany({ where: { organizationId }, select: { id: true, conditions: true } })) {
    const before = readConditions(r.conditions);
    if (!before?.length) continue;
    const after = before.map(c => ({ ...c, values: c.values.map(v => next(c, v) ?? v), ...(c.codes && { codes: c.codes.map(v => next(asCodes(c), v) ?? v) }) }));
    if (JSON.stringify(after) !== JSON.stringify(before)) await tx.approvalRule.update({ where: { id: r.id }, data: { conditions: after } });
  }
}

/** The rule that looks at this chart, this part of it, or this one code. */
export async function ruleOnChart(organizationId: string, chartId: string, position?: number, code?: string): Promise<string | null> {
  const rules = await prisma.approvalRule.findMany({ where: { organizationId }, select: { name: true, conditions: true } }), start = position === undefined ? `${chartId}|` : code === undefined ? `${chartId}|${position}|` : null;
  const hit = ruleWith(rules, (c, v) => (c.field === "code" && (start ? v.startsWith(start) : v === codeValue(chartId, position!, code!))) || (c.field === "chart" && position === undefined && v === chartId));
  return hit ? `the rule "${hit.name}"` : null;
}

/** Whether anything was ever booked with a code in this place of the chart, or with this very code. */
export async function everBooked(chartId: string, position: number, code?: string): Promise<boolean> {
  const at = String(position), c = code ?? null;
  const [r] = await prisma.$queryRaw<{ used: boolean }[]>`SELECT (
    EXISTS (SELECT 1 FROM "Requisition" WHERE "chartOfAccountId" = ${chartId} AND COALESCE("glCoding"->>${at}, '') <> '' AND (${c}::text IS NULL OR "glCoding"->>${at} = ${c}))
    OR EXISTS (SELECT 1 FROM "PurchaseOrder" WHERE "chartOfAccountId" = ${chartId} AND COALESCE("glCoding"->>${at}, '') <> '' AND (${c}::text IS NULL OR "glCoding"->>${at} = ${c}))
    OR EXISTS (SELECT 1 FROM "RequisitionLineItem" WHERE "glCoaId" = ${chartId} AND COALESCE("glCoding"->>${at}, '') <> '' AND (${c}::text IS NULL OR "glCoding"->>${at} = ${c}))
    OR EXISTS (SELECT 1 FROM "PurchaseOrderLineItem" WHERE "glCoaId" = ${chartId} AND COALESCE("glCoding"->>${at}, '') <> '' AND (${c}::text IS NULL OR "glCoding"->>${at} = ${c}))
    OR EXISTS (SELECT 1 FROM "InvoiceLine" WHERE "glCoaId" = ${chartId} AND COALESCE("glCoding"->>${at}, '') <> '' AND (${c}::text IS NULL OR "glCoding"->>${at} = ${c}))) AS used`;
  return r.used;
}

/** What sends approvals to this group, or null. */
export async function groupUsedBy(organizationId: string, id: string): Promise<string | null> {
  const [rule, lists, charts, values] = await Promise.all([
    prisma.approvalRule.findFirst({ where: { organizationId, OR: [{ watcherGroupIds: { has: id } }, { steps: { some: { approverGroupIds: { has: id } } } }] }, select: { name: true } }),
    prisma.lookup.findMany({ where: { organizationId, reviewers: { not: Prisma.DbNull } }, select: { label: true, reviewers: true } }),
    prisma.chartOfAccount.findMany({ where: { organizationId, reviewers: { not: Prisma.DbNull } }, select: { name: true, reviewers: true } }),
    prisma.coaSegmentValue.findMany({ where: { segment: { chartOfAccount: { organizationId } }, reviewers: { not: Prisma.DbNull } }, select: { code: true, reviewers: true } }),
  ]);
  const named = (x: unknown) => Object.values(readReviewers(x) ?? {}).some(n => n.groups.includes(id));
  const code = [...lists.map(l => ({ name: l.label, r: l.reviewers })), ...charts.map(c => ({ name: c.name, r: c.reviewers })), ...values.map(v => ({ name: v.code, r: v.reviewers }))].find(x => named(x.r));
  return rule ? `the rule "${rule.name}"` : code ? `"${code.name}"` : null;
}
