import { NextRequest, NextResponse } from "next/server";
import { invoiceAccess } from "@/lib/invoice-access";
import { attachInvoiceFile } from "@/lib/invoice-file";
import { prisma } from "@/lib/prisma";
import { openInvoiceFile } from "@/lib/supabase/storage";

type C = { params: Promise<{ id: string }> };

/** Opens the supplier's original, on a link that stops working a minute later. */
export async function GET(_req: NextRequest, ctx: C) {
  const a = await invoiceAccess();
  if ("error" in a) return a.error;
  const inv = await prisma.invoice.findFirst({ where: { id: (await ctx.params).id, organizationId: a.org.id } });
  const url = inv && await openInvoiceFile(inv);
  return url ? NextResponse.redirect(url) : NextResponse.json({ error: "This file isn't available" }, { status: 404 });
}

export async function POST(req: NextRequest, ctx: C) {
  const a = await invoiceAccess();
  if ("error" in a) return a.error;
  const inv = await prisma.invoice.findFirst({ where: { id: (await ctx.params).id, organizationId: a.org.id } });
  if (!inv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // What a supplier sent is evidence, so the buyer can't swap it. They can reject the invoice instead.
  if (inv.filePath && inv.source === "SUPPLIER") return NextResponse.json({ error: "The supplier sent this file, so it can't be replaced" }, { status: 422 });
  return attachInvoiceFile(req, inv, a.profile);
}
