import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateApiRequest, apiOk, apiErr } from "@/lib/api-auth";
import { fromApi } from "@/lib/supplier-api";
import { editSupplier, moveSupplier } from "@/lib/supplier-change";
type P = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: P) {
  const { id } = await params; const a = await validateApiRequest(req, "suppliers:read");
  if ("error" in a) return apiErr(a.error, a.status);
  const d = await prisma.supplier.findFirst({ where:{id,organizationId:a.ctx.organizationId}, include:{contacts:true}, omit:{portalTokenHash:true} });
  if (!d) return apiErr("Not found",404); return apiOk(d);
}

const MOVES = ["ACTIVE", "PENDING_APPROVAL", "BLOCKED", "INACTIVE"] as const;

/** Changes a supplier's details, or its status under the same rules as the app. */
export async function PATCH(req: NextRequest, { params }: P) {
  const { id } = await params; const a = await validateApiRequest(req, "suppliers:write");
  if ("error" in a) return apiErr(a.error, a.status);
  const { organizationId, clientName } = a.ctx, actor = { name: clientName };
  const supplier = await prisma.supplier.findFirst({ where:{id,organizationId} });
  if (!supplier) return apiErr("Not found",404);
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return apiErr("Invalid JSON",400);
  const fields = fromApi(b), editing = Object.keys(fields).length > 0;
  if (b.status !== undefined) {
    const to = MOVES.find(m => m === String(b.status).toUpperCase());
    if (!to) return apiErr(`status must be one of ${MOVES.join(", ")}`, 422);
    if (editing) return apiErr("Change the fields and the status in separate requests", 422);
    const r = await moveSupplier({ organizationId, actor, supplierId: id, to, reason: typeof b.reason === "string" ? b.reason : "" });
    return r.ok === false ? apiErr(r.error, r.status) : apiOk(r.supplier);
  }
  if (!editing) return apiErr("Nothing to update", 422);
  const r = await editSupplier({ organizationId, actor, supplier, body: fields, mayEditBank: false });
  return r.ok === false ? apiErr(r.error, r.status) : apiOk(r.supplier);
}
