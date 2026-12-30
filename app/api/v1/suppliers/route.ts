import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { wake } from "@/lib/agents/events";
import { apiErr, validateApiRequest } from "@/lib/api-auth";
import { fromApi } from "@/lib/supplier-api";
import { createSupplier } from "@/lib/supplier-change";
import { failed } from "@/lib/api-error";

// Leaves time for the agent this may start, which works after the answer has been sent.
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const v = await validateApiRequest(req, "suppliers:read");
  if ("error" in v) return NextResponse.json({ error: v.error }, { status: v.status });
  const a = v.ctx;
  try {
    const { searchParams:sp } = req.nextUrl;
    const status = sp.get("status")||undefined;
    const offset = Math.max(parseInt(sp.get("offset")||"0")||0,0);
    const limit  = Math.min(Math.max(parseInt(sp.get("limit")||"50")||50,1),200);
    const [data,total] = await Promise.all([
      prisma.supplier.findMany({ where:{ organizationId:a.organizationId, ...(status?{status:status as any}:{}) }, orderBy:{ name:"asc" }, skip:offset, take:limit, omit:{portalTokenHash:true} }),
      prisma.supplier.count({ where:{ organizationId:a.organizationId, ...(status?{status:status as any}:{}) } }),
    ]);
    return NextResponse.json({ data, pagination:{ total,offset,limit } });
  } catch(e:any) { return failed("v1/suppliers GET", e); }
}

/** Adds a supplier awaiting onboarding. It can't be ordered from until it's approved. */
export async function POST(req: NextRequest) {
  const v = await validateApiRequest(req, "suppliers:write");
  if ("error" in v) return apiErr(v.error, v.status);
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return apiErr("Invalid JSON", 400);
  const r = await createSupplier({ organizationId: v.ctx.organizationId, actor: { name: v.ctx.clientName }, body: fromApi(b) });
  if (r.ok) wake(v.ctx.organizationId, "supplier-invitations", { supplierId: r.supplier.id });
  return r.ok === false ? apiErr(r.error, r.status) : NextResponse.json({ data: r.supplier }, { status: 201 });
}
