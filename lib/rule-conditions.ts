import { z } from "zod";

// When a rule applies. Every condition has to hold, and each is met by any one of its values. No database, so the settings
// page describes a rule with the same words the engine reads it by.

/** What a rule can look at. The order is the order people choose from. */
export const FIELDS = {
  supplier: { label: "Supplier", many: "suppliers" },
  supplierChoice: { label: "Supplier chosen", many: "choices" },
  supplierRisk: { label: "Supplier risk", many: "levels" },
  chart: { label: "Chart of accounts", many: "charts" },
  code: { label: "Account code", many: "codes" },
  costCenter: { label: "Cost centre", many: "cost centres" },
  category: { label: "Category", many: "categories" },
  department: { label: "Department", many: "departments" },
  requester: { label: "Requester", many: "people" },
  kind: { label: "Goods or services", many: "kinds" },
  priority: { label: "Priority", many: "priorities" },
  currency: { label: "Currency", many: "currencies" },
} as const;
export type FieldKey = keyof typeof FIELDS;
export const FIELD_KEYS = Object.keys(FIELDS) as [FieldKey, ...FieldKey[]];

/** The fields whose choices are always the same. The rest come from the workspace. */
export const FIXED: Partial<Record<FieldKey, { value: string; label: string }[]>> = {
  supplierChoice: [{ value: "FIND", label: "None, Procurement finds one" }, { value: "NEW", label: "New to us" }, { value: "REVIEW", label: "Still being onboarded" }, { value: "APPROVED", label: "Approved" }],
  supplierRisk: [{ value: "LOW", label: "Low" }, { value: "MEDIUM", label: "Medium" }, { value: "HIGH", label: "High" }, { value: "CRITICAL", label: "Critical" }],
  kind: [{ value: "GOODS", label: "Goods" }, { value: "SERVICES", label: "Services" }],
  priority: [{ value: "LOW", label: "Low" }, { value: "MEDIUM", label: "Medium" }, { value: "HIGH", label: "High" }, { value: "CRITICAL", label: "Critical" }],
};

export const conditionSchema = z.object({ field: z.enum(FIELD_KEYS, "Choose what the rule looks at"), not: z.boolean().default(false), values: z.array(z.string().trim().min(1).max(260)).min(1, "Choose at least one value for each condition, or remove it").max(100, "A condition can list at most 100 values").transform(v => [...new Set(v)]) });
export const conditionsSchema = z.array(conditionSchema).max(10, "A rule can have at most 10 conditions").default([]);
export type Condition = z.infer<typeof conditionSchema>;
/** Saved ones that no longer make sense are kept as unreadable, so a rule is never applied more widely than it was written. */
export function readConditions(saved: unknown): Condition[] | null {
  if (saved == null) return [];
  const p = conditionsSchema.safeParse(saved);
  return p.success ? p.data : null;
}

/** An account code is only the same one within its chart and its part of the code. */
export const codeValue = (chartId: string, position: number | string, code: string) => `${chartId}|${position}|${code}`;

/** What's known about a request, as lists: it can have items from several suppliers, booked to several codes. */
export type Facts = Record<FieldKey, string[]>;
export const noFacts = (): Facts => Object.fromEntries(FIELD_KEYS.map(k => [k, [] as string[]])) as Facts;
const lc = (s: string) => s.trim().toLowerCase();

/** Pure. "Is not" means none of the values are on the request at all. */
export function holds(conditions: Condition[], facts: Facts): boolean {
  return conditions.every(c => { const has = new Set(facts[c.field].map(lc)); return c.values.some(v => has.has(lc(v))) !== c.not; });
}

type Ruled = { minAmount: unknown; maxAmount: unknown; category: string | null; department: string | null; conditions: unknown };
/** Pure. Whether a saved rule applies. Category and department also have places of their own from before there were conditions. */
export function applies(r: Ruled, amount: number, facts: Facts): boolean {
  const conditions = readConditions(r.conditions);
  if (!conditions) return false;
  return (r.minAmount == null || amount >= Number(r.minAmount)) && (r.maxAmount == null || amount <= Number(r.maxAmount))
    && (r.category == null || facts.category.includes(r.category)) && (r.department == null || facts.department.includes(r.department)) && holds(conditions, facts);
}

/** "Supplier is Dell or Lenovo", for reading a rule back. */
export function inWords(c: Condition, name: (field: FieldKey, value: string) => string): string {
  const names = c.values.slice(0, 3).map(v => name(c.field, v)), more = c.values.length - names.length;
  return `${FIELDS[c.field].label} is ${c.not ? "not " : ""}${more > 0 ? `${names.join(", ")} or ${more} more` : names.length < 2 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`}`;
}
