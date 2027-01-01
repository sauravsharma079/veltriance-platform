import { NextResponse } from "next/server";
import { activeDelegators } from "@/lib/approval-delegation";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { canSeeRequisition } from "@/lib/requisition-access";

export const MAX_FILES = 20;

/** Pure: who may add files to a request, and take them away again. Anyone who can open the request can read them. */
export function fileRights(r: { requestorId: string; status: string }, user: { id: string; role: string }) {
  const works = r.requestorId === user.id || user.role === "PROCUREMENT" || user.role === "ADMIN";
  return { mayAdd: works && r.status !== "REJECTED" && r.status !== "CANCELLED", mayRemove: works && r.status === "DRAFT" };
}

/** The caller and the request, if they may open it. */
export async function requestFiles(id: string) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return { error: a.error! };
  const [request, covering] = await Promise.all([
    prisma.requisition.findFirst({ where: { id, organizationId: a.org.id }, select: { id: true, requisitionNumber: true, requestorId: true, status: true, watchers: { select: { userId: true } }, approvalSteps: { select: { stepType: true, approverId: true, sequence: true, status: true } } } }),
    activeDelegators(a.profile.id),
  ]);
  if (!request || !canSeeRequisition(request, a.profile, covering)) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { org: a.org, profile: a.profile, request, ...fileRights(request, a.profile) };
}
