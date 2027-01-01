import { NextRequest, NextResponse } from "next/server";
import { supplierAccess } from "@/lib/supplier-access";
import { changeSite, removeSite, standSite } from "@/lib/supplier-sites-server";

type Ctx = { params: Promise<{ id: string; siteId: string }> };
const answer = (r: { ok: true; site: { id: string } } | { ok: false; status: number; error: string }) => (r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ site: r.site }));

/** Changes a site's details, or with `active` stops or restarts ordering from it. Stopping one is for Procurement, as it is for a supplier. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id, siteId } = await ctx.params, body = await req.json().catch(() => null), standing = typeof body?.active === "boolean";
  const a = await supplierAccess(id, standing ? "manage" : "edit", null);
  if ("error" in a) return a.error;
  const o = { supplier: a.supplier, actor: a.profile, siteId };
  return answer(standing ? await standSite({ ...o, active: body.active, reason: typeof body.reason === "string" ? body.reason.slice(0, 500) : undefined }) : await changeSite({ ...o, body, pays: a.rights.manage }));
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id, siteId } = await ctx.params, a = await supplierAccess(id, "edit", null);
  if ("error" in a) return a.error;
  return answer(await removeSite({ supplier: a.supplier, actor: a.profile, siteId }));
}
