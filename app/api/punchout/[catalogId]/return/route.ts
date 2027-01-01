import { NextRequest, NextResponse } from "next/server";
import { errorDetail } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { withNumber } from "@/lib/numbering";
import { basketIn, hasDangerousXmlDeclarations, parsePunchOutOrderMessage } from "@/lib/cxml";
import { inOrder } from "@/lib/lines";

/**
 * POST /api/punchout/[catalogId]/return
 *
 * Hit directly by the USER'S BROWSER, form-posted here by the supplier's
 * site once they finish shopping (per the cXML PunchOut spec — this is not
 * a server-to-server call, so no Supabase session cookie can be relied on).
 * Authentication is entirely via the BuyerCookie matching a PENDING
 * PunchoutSession created by the /setup endpoint. A malformed or hostile
 * payload must never 500 — it should fail safely and redirect the user
 * somewhere sane.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ catalogId: string }> }) {
  // Only the path, so the browser stays at the address it was sent back to, where this person is signed in.
  const go = (path: string) => new NextResponse(null, { status: 303, headers: { Location: path } });
  const fallback = (reason: string) => go(`/dashboard/catalogs?punchoutError=${encodeURIComponent(reason)}`);

  try {
    const { catalogId } = await ctx.params;
    const contentType = req.headers.get("content-type") || "";
    const rawBody = await req.text();

    let cxml: string;
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const basket = basketIn(new URLSearchParams(rawBody));
      if (!basket) return fallback("The supplier's shop didn't send a cart back. Please try again");
      cxml = basket;
    } else {
      cxml = rawBody;
    }

    if (hasDangerousXmlDeclarations(cxml)) return fallback("The supplier's shop sent back something we can't accept");

    let order;
    try { order = parsePunchOutOrderMessage(cxml); }
    catch (e) { console.error("[punchout return]", errorDetail(e)); return fallback("We couldn't read the cart the supplier's shop sent back. Please try again"); }

    const session = await prisma.punchoutSession.findUnique({
      where: { buyerCookie: order.buyerCookie },
      include: { catalog: true },
    });
    if (!session || session.catalogId !== catalogId) return fallback("We couldn't match this cart to your visit. Open the shop again from here");
    if (session.status !== "PENDING") return fallback("This cart has already been turned into a request");
    if (session.expiresAt < new Date()) {
      await prisma.punchoutSession.update({ where: { id: session.id }, data: { status: "EXPIRED" } });
      return fallback("Your visit to the shop timed out. Open it again from here");
    }

    if (order.items.length === 0) {
      await prisma.punchoutSession.update({ where: { id: session.id }, data: { status: "ERROR", errorMessage: "Empty cart returned", returnedCartXml: cxml } });
      return fallback("The cart was empty, so no request was created");
    }

    // Claimed before anything is created, so a cart posted twice at once still makes one request.
    const claimed = await prisma.punchoutSession.updateMany({ where: { id: session.id, status: "PENDING" }, data: { status: "RETURNED", returnedCartXml: cxml } });
    if (claimed.count === 0) return fallback("This cart has already been turned into a request");

    const lineItems = order.items.map(it => {
      const lineTotal = it.quantity * it.unitPrice;
      return { ...it, lineTotal };
    });
    const totalAmount = lineItems.reduce((s, li) => s + li.lineTotal, 0);
    const currency = lineItems[0]?.currency || "INR";

    const requisition = await withNumber("REQUEST", session.organizationId, requisitionNumber => prisma.requisition.create({
      data: {
        organizationId: session.organizationId,
        requisitionNumber,
        title: `Punchout order — ${session.catalog.name}`,
        status: "DRAFT",
        intakeSource: "PUNCHOUT",
        requestorId: session.requestorId,
        currency,
        totalAmount,
        taxAmount: 0,
        businessJustification: `Created from a punchout session with ${session.catalog.name}. Review the cart below before submitting for approval.`,
        lineItems: {
          create: inOrder<(typeof lineItems)[number]>(lineItems).map(li => ({
            createdAt: li.createdAt, description: li.description,
            partNumber: li.supplierPartId || null,
            siteId: session.catalog.siteId,
            supplierId: session.catalog.supplierId, // part numbers only mean something to the shop they came from
            quantity: li.quantity,
            unitPrice: li.unitPrice,
            lineTotal: li.lineTotal,
            taxRate: 0,
            taxAmount: 0,
          })),
        },
      },
    })).catch(async e => {
      // Nothing was saved, so the claim is given back and the same cart can be sent again.
      await prisma.punchoutSession.updateMany({ where: { id: session.id, status: "RETURNED", requisitionId: null }, data: { status: "PENDING" } }).catch(() => {});
      throw e;
    });

    await prisma.punchoutSession.update({
      where: { id: session.id },
      data: { requisitionId: requisition.id },
    });

    return go(`/dashboard/requisitions/${requisition.id}`);
  } catch (e) {
    console.error("[punchout return]", errorDetail(e));
    return fallback("Your cart couldn't be saved. Please send it from the shop again");
  }
}
