const FIELDS: Record<string, string> = { name: "name", contact_email: "contactEmail", contact_name: "contactName", contact_phone: "contactPhone", website: "website", category: "category", payment_terms: "paymentTerms", tier: "tier", city: "city", country: "country", tax_id: "taxId", currency: "currency", preferred: "preferred", business_justification: "businessJustification" };

/** The public API's snake_case names, turned into ours. Anything it doesn't offer is left out. */
export const fromApi = (b: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(FIELDS).filter(([k]) => b[k] !== undefined).map(([k, v]) => [v, b[k]]));
