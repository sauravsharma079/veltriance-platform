import { z } from "zod";
import { STEP_KEYS } from "@/lib/settings-words";

const amount = z.number("Amounts have to be numbers").nonnegative("Amounts can't be below zero").max(1e12, "That amount is too large").nullable().optional();
const words = z.string().trim().max(120).nullable().optional().transform(v => v || null);
const step = z.object({
  stepType: z.enum(STEP_KEYS, "Choose who approves at each step"),
  stepLabel: z.string().trim().max(80).nullable().optional().transform(v => v || null),
  approverUserIds: z.array(z.string()).max(20, "Name at most 20 people in one step").default([]).transform(ids => [...new Set(ids)]),
  approverMode: z.enum(["ANY", "ALL"]).default("ANY"),
}).refine(s => s.stepType !== "CUSTOM" || s.approverUserIds.length > 0, "Choose the people who approve");

/** A rule with no steps would let everything it matches through with nobody asked, so there is always at least one. */
export const ruleSchema = z.object({
  name: z.string("Give the rule a name").trim().min(1, "Give the rule a name").max(120, "That name is too long"),
  active: z.boolean().default(true), minAmount: amount, maxAmount: amount, category: words, department: words,
  steps: z.array(step, "Add at least one approval step").min(1, "Add at least one approval step").max(10, "A rule can have at most 10 steps"),
}).refine(r => r.minAmount == null || r.maxAmount == null || r.minAmount <= r.maxAmount, "The lowest amount is above the highest one");
export type RuleInput = z.infer<typeof ruleSchema>;

export const stepRows = (steps: RuleInput["steps"]) => steps.map((s, i) => ({ ...s, sequence: i + 1 }));
/** Purchase requests are the only thing approval rules decide. "INTAKE" is an older name for the same thing. */
export const RULE_MODULES = ["REQUISITION", "INTAKE"];
