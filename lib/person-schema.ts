import { z } from "zod";
import { ROLE_KEYS } from "@/lib/settings-words";

const optional = (max = 160) => z.string().trim().max(max).nullable().optional().transform(v => (v === undefined ? undefined : v || null)); // left out keeps it, empty clears it
export const personSchema = z.object({
  name: z.string("Give their name").trim().min(1, "Give their name").max(120, "That name is too long"),
  role: z.enum(ROLE_KEYS, "Choose what they can do"),
  managerId: optional(), jobTitle: optional(), department: optional(), employeeId: optional(60), businessUnit: optional(), costCenter: optional(),
  addressLine1: optional(), addressLine2: optional(), city: optional(), state: optional(), postalCode: optional(20), country: optional(),
});
export const newPersonSchema = personSchema.extend({ email: z.string("Give their email address").trim().toLowerCase().pipe(z.email("That email address isn't valid")), role: z.enum(ROLE_KEYS, "Choose what they can do").default("REQUESTOR") });
