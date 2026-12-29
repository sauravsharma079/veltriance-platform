import { NextRequest, NextResponse } from "next/server";
import { attachInvoiceFile } from "@/lib/invoice-file";
import { prisma } from "@/lib/prisma";
import { requireSupplier, type SupplierSession } from "@/lib/supplier-session";
import { openInvoiceFile } from "@/lib/supabase/storage";

type C = { params: Promise<{ id: string }> };

/** Only invoices this supplier sent themselves. One the buyer entered, and what they attached to it, stays with the buyer. */
const own = async (s: SupplierSession, ctx: C) => prisma.invoice.findFirst({ where: { id: (await ctx.params).id, supplierId: s.supplier.id, organizationId: s.supplier.organizationId, source: "SUPPLIER" } });

export async function GET(_req: NextRequest, ctx: C) {
  const a = await requireSupplier();
  if ("error" in a) return a.error;
  const inv = await own(a.s, ctx), url = inv && await openInvoiceFile(inv);
  return url ? NextResponse.redirect(url) : NextResponse.json({ error: "This file isn't available" }, { status: 404 });
}

export async function POST(req: NextRequest, ctx: C) {
  const a = await requireSupplier();
  if ("error" in a) return a.error;
  const inv = await own(a.s, ctx);
  return inv ? attachInvoiceFile(req, inv, { name: `${a.s.supplier.name} (supplier portal)` }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
