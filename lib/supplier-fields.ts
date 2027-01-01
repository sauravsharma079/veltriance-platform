import { z } from "zod";

// What may be written on a supplier, however it arrives: a form, a spreadsheet or another system.

export const text = (max = 200) => z.string().trim().max(max).nullable().transform(v => v || null).optional();
/** A list, or words separated by commas as they'd come from a spreadsheet. The same tag in other capitals is the same tag. */
const tagList = z.union([z.string().transform(t => t.split(/[,;]/)), z.array(z.string())])
  .transform(all => { const seen = new Map<string, string>(); for (const t of all) { const v = t.trim().replace(/\s+/g, " "); if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v); } return [...seen.values()]; })
  .pipe(z.array(z.string().max(30, "Keep each tag to 30 characters or fewer")).max(10, "A supplier can have at most 10 tags"));
export const editSchema = z.object({
  name: z.string().trim().min(1, "A supplier needs a name").max(200).optional(),
  contactEmail: z.union([z.literal(""), z.email("That email address isn't valid")]).nullable().transform(v => v?.toLowerCase() || null).optional(),
  website: text(), code: text(50), taxId: text(50), dunsNumber: text(50), description: text(2000), tier: text(50), groupName: text(120), costCenter: text(120), tags: tagList.optional(), category: text(), subcategory: text(),
  addressLine1: text(), addressLine2: text(), city: text(), state: text(), postalCode: text(30), country: text(80),
  contactName: text(), contactPhone: text(50), paymentTerms: text(100), diversityStatus: text(), notes: text(4000),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR").optional(),
  bankName: text(), bankAccountNumber: text(50), bankRoutingNumber: text(50),
  preferred: z.boolean().optional(), businessCritical: z.boolean().optional(),
  poTransmissionMethod: z.enum(["EMAIL", "CXML", "MANUAL"]).nullable().optional(),
  cxmlEndpoint: z.union([z.literal(""), z.url("The cXML address must be a web address").refine(u => /^https?:\/\//i.test(u), "The cXML address must start with http:// or https://")]).nullable().transform(v => v || null).optional(),
  assignedUserId: z.string().nullable().transform(v => v || null).optional(),
});
