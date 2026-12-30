import { z } from "zod";
import { QUESTION_TYPES, type QuestionType } from "@/lib/settings-words";

const list = z.array(z.string().trim().min(1).max(160)).max(200).transform(v => [...new Set(v)]);
export const questionEdit = z.object({
  name: z.string("Write the question").trim().min(1, "Write the question").max(160, "That question is too long"),
  required: z.boolean(), options: list, categories: list, helpText: z.string().trim().max(300, "Keep the hint under 300 characters").nullable().transform(v => v || null), active: z.boolean(),
}).partial();
export const questionCreate = questionEdit.required({ name: true }).extend({
  entity: z.enum(["REQUISITION", "SUPPLIER"], "Choose who is asked"), fieldType: z.enum(Object.keys(QUESTION_TYPES) as [QuestionType, ...QuestionType[]], "Choose the kind of answer"),
  conditions: z.record(z.string(), z.array(z.string())).optional(),
});
export const choicesProblem = (type: string, options: string[] | undefined) => (type === "DROPDOWN" && (options?.length ?? 0) < 2 ? "Give at least two answers to choose from" : null);
