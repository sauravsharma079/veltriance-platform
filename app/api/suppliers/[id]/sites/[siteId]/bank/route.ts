import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { decideSiteAccount, enterSiteAccount, seeSiteAccounts } from "@/lib/site-bank-server";
import { supplierAccess } from "@/lib/supplier-access";

type Ctx = { params: Promise<{ id: string; siteId: string }> };
const bad = (r: { status: number; error: string }) => NextResponse.json({ error: r.error }, { status: r.status });

/** The account a site is paid into and the one waiting, in full. Only for the people who approve and pay, and it's written down. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id, siteId } = await ctx.params, a = await supplierAccess(id, "manage", null);
  if ("error" in a) return a.error;
  const r = await seeSiteAccounts({ supplier: a.supplier, actor: a.profile, siteId });
  return r.ok === false ? bad(r) : NextResponse.json({ now: r.now, waiting: r.waiting }, { headers: { "Cache-Control": "no-store" } });
}

/** Enters an account for someone else to approve. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const { id, siteId } = await ctx.params, a = await supplierAccess(id, "manage", null);
  if ("error" in a) return a.error;
  try {
    const r = await enterSiteAccount({ supplier: a.supplier, orgName: a.org.name, actor: a.profile, siteId, body: await req.json().catch(() => null), origin: req.nextUrl.origin });
    return r.ok === false ? bad(r) : NextResponse.json({ asked: r.asked, nobody: r.nobody }, { status: 201 });
  } catch (e) { return failed("suppliers/[id]/sites/[siteId]/bank POST", e); }
}

/** Approves, refuses or takes back the one that's waiting. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id, siteId } = await ctx.params, a = await supplierAccess(id, "manage", null);
  if ("error" in a) return a.error;
  try {
    const r = await decideSiteAccount({ supplier: a.supplier, orgName: a.org.name, actor: a.profile, siteId, body: await req.json().catch(() => null) });
    return r.ok === false ? bad(r) : NextResponse.json({ ok: true });
  } catch (e) { return failed("suppliers/[id]/sites/[siteId]/bank PATCH", e); }
}
