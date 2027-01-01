import { z } from "zod";

export const answersSchema = z.record(z.string().max(40), z.object({ a: z.enum(["YES", "PARTLY", "NO", "NA"]), note: z.string().trim().max(1000).optional() })).refine(r => Object.keys(r).length <= 100, "Too many answers");
