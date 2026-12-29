import { prisma } from "@/lib/prisma";

type Ids = (string | null | undefined)[];
export type Refs = { users?: Ids; suppliers?: Ids; roles?: Ids; groups?: Ids; charts?: Ids };

/**
 * An id sent by the browser proves nothing about whose record it is. Returns what to tell the caller when any
 * of them isn't in this workspace, or null when they all are.
 */
export async function outsideWorkspace(organizationId: string, refs: Refs): Promise<string | null> {
  const check = async (ids: Ids | undefined, message: string, count: (where: { organizationId: string; id: { in: string[] } }) => Promise<number>) => {
    const wanted = [...new Set((ids ?? []).filter((x): x is string => !!x))];
    return wanted.length === 0 || (await count({ organizationId, id: { in: wanted } })) === wanted.length ? null : message;
  };
  const found = await Promise.all([
    check(refs.users, "That person isn't in this workspace", where => prisma.user.count({ where })),
    check(refs.suppliers, "Supplier not found", where => prisma.supplier.count({ where })),
    check(refs.roles, "Role not found", where => prisma.workspaceRole.count({ where })),
    check(refs.groups, "Content group not found", where => prisma.contentGroup.count({ where })),
    check(refs.charts, "Chart of accounts not found", where => prisma.chartOfAccount.count({ where })),
  ]);
  return found.find(Boolean) ?? null;
}
