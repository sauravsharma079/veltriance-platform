import { NextRequest } from "next/server";
import { RequisitionPriority } from "@prisma/client";
import { z } from "zod";
import { dropUnsentOrders } from "@/lib/direct-order-drop";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { firstOf } from "@/lib/before-approval";
import { closeQuotes } from "@/lib/request-quotes";
import { submitDraft } from "@/lib/requisition-submit";
import { IN_APPROVAL } from "@/lib/requisition-status";
import { validateApiRequest, apiOk, apiErr } from "@/lib/api-auth";
import { problem } from "@/lib/errors";
import { LINE_ORDER } from "@/lib/lines";
type P = { params: Promise<{ id: string }> };
export async function GET(req: NextRequest, { params }: P) {
  const { id } = await params; const a = await validateApiRequest(req, "requisitions:read");
  if ("error" in a) return apiErr(a.error, a.status);
  const d = await prisma.requisition.findFirst({ where: { id, organizationId: a.ctx.organizationId }, include: { requestor: { select:{id:true,name:true,email:true} }, lineItems: { orderBy: LINE_ORDER, include: { supplier: { select:{id:true,name:true} } } }, approvalSteps: { orderBy:{sequence:"asc"}, include:{approver:{select:{id:true,name:true,email:true}}} } } });
  if (!d) return apiErr("Not found", 404); return apiOk(d);
}

const schema = z.object({
  status: z.enum(["SUBMITTED", "CANCELLED"]).optional(),
  title: z.string().trim().min(1).max(300).optional(), category: z.string().trim().min(1).max(200).optional(), priority: z.string().transform(p => p.toUpperCase()).pipe(z.nativeEnum(RequisitionPriority)).optional(),
});

/** Edits a draft, submits it into the normal approval process, or cancels one that isn't approved yet. */
export async function PATCH(req: NextRequest, { params }: P) {
  const { id } = await params; const a = await validateApiRequest(req, "requisitions:write");
  if ("error" in a) return apiErr(a.error, a.status);
  const { organizationId, clientName } = a.ctx;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return apiErr(`${p.error.issues[0]?.path.join(".") || "body"}: ${problem(p.error)}`, 422);
  const { status, ...fields } = p.data, editing = Object.keys(fields).length > 0;
  if (!status && !editing) return apiErr("Nothing to update", 422);
  if (status === "CANCELLED" && editing) return apiErr("Change the fields and the status in separate requests", 422);
  const e = await prisma.requisition.findFirst({ where: { id, organizationId }, include: { requestor: { select: { id: true, name: true, role: true, managerId: true } }, organization: { select: { name: true } }, _count: { select: { lineItems: true } } } });
  if (!e) return apiErr("Not found", 404);
  const log = (action: "UPDATED" | "CANCELLED", details: Record<string, unknown>) => logAudit({ organizationId, userName: clientName, action, entity: "REQUISITION", entityId: id, entityLabel: e.requisitionNumber, details });

  if (editing) {
    const saved = await prisma.requisition.updateMany({ where: { id, status: "DRAFT" }, data: fields });
    if (saved.count === 0) return apiErr(`Only a draft can be edited. This request is ${e.status}`, 422);
    await log("UPDATED", { fields: Object.keys(fields) });
  }
  if (status === "SUBMITTED") {
    if (e._count.lineItems === 0) return apiErr("Add at least one item before submitting", 422);
    const requisition = await prisma.requisition.findUniqueOrThrow({ where: { id } });
    const r = await submitDraft({ requisition, organizationId, actor: e.requestor, via: clientName });
    if (r.status !== 200) return apiErr((r.json as { error: string }).error, r.status);
  } else if (status === "CANCELLED") {
    // Once approved, there may be an order or a sourcing event behind it, and those have to be dealt with first.
    const done = await prisma.requisition.updateMany({ where: { id, status: { in: ["DRAFT", ...IN_APPROVAL] } }, data: { status: "CANCELLED" } });
    if (done.count === 0) return apiErr(`This request is ${e.status}, so it can't be cancelled here. If it has an order, cancel the order`, 422);
    await dropUnsentOrders(id, "The request for it was cancelled");
    if (firstOf(e.customFieldAnswers)) await closeQuotes({ organizationId, eventId: e.sourcingEventId, orgName: e.organization.name });
    await log("CANCELLED", { from: e.status });
  }
  return apiOk(await prisma.requisition.findUnique({ where: { id }, select: { id: true, requisitionNumber: true, status: true, updatedAt: true } }));
}
