import { prisma } from "@/lib/prisma";

/** Who to ask about a setting. Only people who can still sign in. */
export async function adminNames(organizationId: string): Promise<string[]> {
  const rows = await prisma.user.findMany({ where: { organizationId, role: "ADMIN", authId: { not: null }, NOT: { authId: { startsWith: "pending_" } } }, orderBy: { name: "asc" }, take: 3, select: { name: true } });
  return rows.map(r => r.name);
}
