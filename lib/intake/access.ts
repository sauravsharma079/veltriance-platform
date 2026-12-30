import { NextResponse } from "next/server";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";

/** Anyone signed in to a workspace that buys here, with the parts of their profile a request starts from. */
export async function intakeAccess() {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return { error: a.error as NextResponse };
  const profile = await prisma.user.findUniqueOrThrow({ where: { id: a.profile.id }, select: { id: true, name: true, role: true, managerId: true, department: true, businessUnit: true, costCenter: true } });
  return { org: a.org, profile };
}
