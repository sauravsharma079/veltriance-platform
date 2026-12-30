import { prisma } from "@/lib/prisma";
import type { Question } from "@/lib/intake/answers";

/** The extra questions this workspace asks about a category. The form, the assistant and the server all use this list. */
export async function questionsFor(organizationId: string, category: string | null): Promise<Question[]> {
  const all = await prisma.customField.findMany({ where: { organizationId, entity: "REQUISITION", active: true }, orderBy: { sortOrder: "asc" }, select: { fieldKey: true, name: true, fieldType: true, required: true, options: true, helpText: true, categories: true } });
  return all.filter(f => f.categories.length === 0 || (!!category && f.categories.includes(category))).map(({ categories: _, ...f }) => f);
}
