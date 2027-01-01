import { NextRequest, NextResponse } from "next/server";
import { supplierAccess } from "@/lib/supplier-access";
import { addSite } from "@/lib/supplier-sites-server";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "edit", null);
  if ("error" in a) return a.error;
  const r = await addSite({ supplier: a.supplier, actor: a.profile, body: await req.json().catch(() => null), pays: a.rights.manage });
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ site: r.site }, { status: 201 });
}
