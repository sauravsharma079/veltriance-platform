import { z } from "zod";

const optional = z.string().trim().max(200).nullish().transform(v => v || null);
export const budgetSchema = z.object({
  name: z.string().trim().min(2, "Give the budget a name").max(120), startDate: z.string().date("Choose the first day"), endDate: z.string().date("Choose the last day"),
  amount: z.number("Enter an amount").positive("Enter an amount above zero").max(1e11, "That amount is too large"), currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR"),
  department: optional, costCenter: optional, category: optional,
  warnPct: z.number("Enter a percentage").int("Use a whole number for the percentage").min(1, "Use a percentage from 1 to 100").max(100, "Use a percentage from 1 to 100"), hardStop: z.boolean(),
}).refine(d => d.endDate >= d.startDate, { message: "The last day can't be before the first", path: ["endDate"] });

/** How the form's fields are kept: the last day counts in full. */
export const budgetRow = ({ startDate, endDate, ...d }: z.infer<typeof budgetSchema>) => ({ ...d, startDate: new Date(startDate), endDate: new Date(`${endDate}T23:59:59Z`) });
