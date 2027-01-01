import { z } from "zod";
import { branchesOf } from "@/lib/approval-branches";
import { conditionsSchema } from "@/lib/rule-conditions";
import { STEP_KEYS } from "@/lib/settings-words";

const amount = z.number("Amounts have to be numbers").nonnegative("Amounts can't be below zero").max(1e12, "That amount is too large").nullable().optional();
const words = z.string().trim().max(120).nullable().optional().transform(v => v || null);
const step = z.object({
  stepType: z.enum(STEP_KEYS, "Choose who approves at each step"),
  stepLabel: z.string().trim().max(80).nullable().optional().transform(v => v || null),
  approverUserIds: z.array(z.string()).max(20, "Name at most 20 people in one step").default([]).transform(ids => [...new Set(ids)]),
  approverGroupIds: z.array(z.string()).max(20, "Name at most 20 groups in one step").default([]).transform(ids => [...new Set(ids)]),
  approverMode: z.enum(["ANY", "ALL"]).default("ANY"),
  /** Runs at the same time as the step before it, instead of after it. */
  beside: z.boolean().default(false),
}).refine(s => s.stepType !== "CUSTOM" || s.approverUserIds.length + s.approverGroupIds.length > 0, "Choose the people or groups who approve");

/** What a rule does when it fits. */
export const RULE_KINDS = ["APPROVAL", "BLOCK", "WARN", "WATCH"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
const people = z.array(z.string()).max(50, "Name at most 50").default([]).transform(ids => [...new Set(ids)]);

/** An approval rule with no steps would let everything it matches through with nobody asked, so there is always at least one. */
export const ruleSchema = z.object({
  kind: z.enum(RULE_KINDS).default("APPROVAL"),
  name: z.string("Give the rule a name").trim().min(1, "Give the rule a name").max(120, "That name is too long"),
  active: z.boolean().default(true), minAmount: amount, maxAmount: amount, category: words, department: words, conditions: conditionsSchema,
  message: z.string().trim().max(400, "Keep the message under 400 characters").nullable().optional().transform(v => v || null),
  watcherUserIds: people, watcherGroupIds: people,
  steps: z.array(step).max(10, "A rule can have at most 10 steps").default([]),
}).refine(r => r.minAmount == null || r.maxAmount == null || r.minAmount <= r.maxAmount, "The lowest amount is above the highest one")
  .refine(r => r.kind !== "APPROVAL" || r.steps.length > 0, "Add at least one approval step")
  .refine(r => (r.kind !== "BLOCK" && r.kind !== "WARN") || !!r.message, "Write what the requester reads")
  .refine(r => r.kind !== "BLOCK" || r.conditions.length > 0 || !!r.category || !!r.department || r.minAmount != null || r.maxAmount != null, "Say when this applies. Without that, nobody could submit anything")
  .refine(r => r.kind !== "WATCH" || r.watcherUserIds.length + r.watcherGroupIds.length > 0, "Choose who is kept informed")
  .refine(r => { const keys = branchesOf(stepRows(r.steps)); return keys.length === r.steps.length; }, "Steps that run at the same time need different names, so people can tell them apart")
  // Only what this kind of rule uses is kept.
  .transform(r => ({ ...r, steps: r.kind === "APPROVAL" ? r.steps : [], message: r.kind === "BLOCK" || r.kind === "WARN" ? r.message : null, ...(r.kind !== "WATCH" && { watcherUserIds: [], watcherGroupIds: [] }) }));
export type RuleInput = z.infer<typeof ruleSchema>;

/** The people, groups, suppliers and charts a rule names, which all have to be this workspace's own. */
export function refsOf(r: RuleInput) {
  const values = (field: string) => r.conditions.filter(c => c.field === field).flatMap(c => c.values);
  return { users: [...r.steps.flatMap(s => s.approverUserIds), ...r.watcherUserIds, ...values("requester")], groups: [...r.steps.flatMap(s => s.approverGroupIds), ...r.watcherGroupIds], suppliers: values("supplier"), charts: [...values("chart"), ...values("code").map(v => v.split("|")[0])] };
}

type Step = z.infer<typeof step>;
/** As they're stored: a step beside the one before it shares its position. */
export function stepRows(steps: Step[]) {
  let n = 0;
  return steps.map(({ beside, ...s }, i) => ({ ...s, sequence: beside && i > 0 ? n : ++n }));
}
/** Purchase requests are the only thing approval rules decide. "INTAKE" is an older name for the same thing. */
export const RULE_MODULES = ["REQUISITION", "INTAKE"];
