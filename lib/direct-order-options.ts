import type { AboutOptions } from "@/components/DirectOrder";
import { listValues } from "@/lib/list-values";
import { prisma } from "@/lib/prisma";

/** What to choose from when saying what an order is for. */
export async function aboutOptions(org: string, me: { department: string | null }): Promise<AboutOptions> {
  const [lists, questions] = await Promise.all([
    listValues(org),
    prisma.customField.findMany({ where: { organizationId: org, entity: "REQUISITION", active: true }, orderBy: { sortOrder: "asc" }, select: { fieldKey: true, name: true, fieldType: true, required: true, options: true, helpText: true, categories: true } }),
  ]);
  return { ...lists, questions, department: me.department ?? "" };
}

const COMMON = ["INR", "USD", "EUR", "GBP", "AUD", "CAD", "SGD", "AED"];
export const currenciesFor = (currency: string) => [...new Set([currency, ...COMMON])];
