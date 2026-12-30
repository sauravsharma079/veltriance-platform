import { prisma } from "@/lib/prisma";

/** The words requests are described with, to choose from when writing a policy or a budget. */
export async function listValues(organizationId: string) {
  const [rows, people] = await Promise.all([
    prisma.lookup.findMany({ where: { organizationId, type: { in: ["CATEGORY", "DEPARTMENT", "COST_CENTER"] }, active: true }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { type: true, label: true } }),
    // Requests take these from the person asking, whether or not they're on a list.
    prisma.user.findMany({ where: { organizationId }, select: { department: true, costCenter: true } }),
  ]);
  const of = (type: string, more: (string | null)[] = []) => [...new Map([...rows.filter(r => r.type === type).map(r => r.label), ...more.flatMap(x => (x?.trim() ? [x.trim()] : []))].reverse().map(x => [x.toLowerCase(), x] as const)).values()].reverse();
  return { categories: of("CATEGORY"), departments: of("DEPARTMENT", people.map(p => p.department)), costCentres: of("COST_CENTER", people.map(p => p.costCenter)) };
}
