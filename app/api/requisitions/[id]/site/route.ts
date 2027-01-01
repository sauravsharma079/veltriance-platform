import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { IN_APPROVAL } from "@/lib/requisition-status";
import { pickSite } from "@/lib/supplier-sites-server";

const schema = z.object({ supplierId: z.string().min(1).max(64), /** The items to move: the ones at this site now. */ from: z.string().max(64).nullable(), siteId: z.string().min(1, "Choose a site").max(64) });

/** Sends part of a request to another of the supplier's sites, for as long as there's no order yet. Who it's from and what it costs stay as they were. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  const id = (await ctx.params).id, parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const d = parsed.data, buyer = a.profile.role === "PROCUREMENT" || a.profile.role === "ADMIN";
  const r = await prisma.requisition.findFirst({ where: { id, organizationId: a.org.id, ...(!buyer && { requestorId: a.profile.id }) }, select: { id: true, requisitionNumber: true } });
  if (!r) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const p = await pickSite({ organizationId: a.org.id, supplierId: d.supplierId, siteId: d.siteId });
  if (p.ok === false) return NextResponse.json({ error: p.error }, { status: 422 });
  // Checked and saved in one step, so it can't cross with the order being raised.
  const moved = await prisma.requisitionLineItem.updateMany({ where: { requisitionId: r.id, supplierId: d.supplierId, siteId: d.from, requisition: { status: { in: ["DRAFT", ...IN_APPROVAL] }, purchaseOrders: { none: {} } } }, data: { siteId: d.siteId } });
  if (moved.count === 0) return NextResponse.json({ error: "This can't be changed any more. Reload the page to see where the request stands" }, { status: 409 });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: { orderedFrom: p.site!.name } });
  return NextResponse.json({ ok: true });
}
