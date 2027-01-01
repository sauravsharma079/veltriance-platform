import { NextRequest, NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { randomUUID } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { moduleGuard } from "@/lib/licensing";
import { getCurrentOrganization } from "@/lib/tenant";
import { addressInUse } from "@/lib/contracts";
import { buildPunchOutSetupRequest, parsePunchOutSetupResponse } from "@/lib/cxml";
import { failed } from "@/lib/api-error";
import { notNow, SOURCE } from "@/lib/catalog-sites";

/**
 * POST /api/punchout/[catalogId]/setup
 *
 * Kicks off a cXML punchout session: builds and sends a PunchOutSetupRequest
 * to the supplier's punchout URL, and returns the StartPage URL the client
 * should navigate the user's browser to. The supplier will later POST the
 * resulting cart back to /api/punchout/[catalogId]/return, correlated via
 * the BuyerCookie generated here (not via session/cookie — see that route).
 */
export async function POST(_req: NextRequest, ctx: { params: Promise<{ catalogId: string }> }) {
  try {
    const { catalogId } = await ctx.params;
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

    const [profile, organization] = await Promise.all([
      prisma.user.findUnique({ where: { authId: user.id } }),
      getCurrentOrganization(),
    ]);
    if (!profile || !organization || profile.organizationId !== organization.id)
      return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

    const blocked = moduleGuard(organization, "INTAKE_TO_PO");
    if (blocked) return blocked;

    const catalog = await prisma.catalog.findFirst({ where: { id: catalogId, organizationId: organization.id }, include: SOURCE });
    if (!catalog) return NextResponse.json({ error: "Catalog not found" }, { status: 404 });
    if (catalog.type !== "PUNCHOUT") return NextResponse.json({ error: "Not a punchout catalog" }, { status: 422 });
    if (catalog.status !== "ACTIVE") return NextResponse.json({ error: "This punchout connection is inactive" }, { status: 422 });
    const no = notNow(catalog);
    if (no) return NextResponse.json({ error: `${no}, so this shop can't be used` }, { status: 422 });
    if (!catalog.punchoutUrl) return NextResponse.json({ error: "No punchout URL configured for this catalog" }, { status: 422 });

    const buyerCookie = `vlt-po-${randomUUID()}`;
    const baseUrl = addressInUse(_req.headers.get("host"));

    const session = await prisma.punchoutSession.create({
      data: {
        organizationId: organization.id,
        catalogId: catalog.id,
        requestorId: profile.id,
        buyerCookie,
        status: "PENDING",
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      },
    });

    const cxmlPayload = buildPunchOutSetupRequest({
      buyerCookie,
      fromDomain: catalog.cxmlFromDomain || "NetworkId",
      fromIdentity: catalog.cxmlFromIdentity || organization.name,
      toDomain: catalog.cxmlToDomain || "NetworkId",
      toIdentity: catalog.cxmlToIdentity || catalog.name,
      senderDomain: catalog.cxmlSenderDomain || catalog.cxmlFromDomain || "NetworkId",
      senderIdentity: catalog.cxmlSenderIdentity || catalog.cxmlFromIdentity || organization.name,
      sharedSecret: catalog.cxmlSharedSecret || "",
      browserFormPostUrl: `${baseUrl}/api/punchout/${catalog.id}/return`,
      userEmail: profile.email,
    });

    const response = await fetch(catalog.punchoutUrl, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8" },
      body: cxmlPayload,
    }).catch(() => null);

    if (!response) {
      await prisma.punchoutSession.update({ where: { id: session.id }, data: { status: "ERROR", errorMessage: "Network error reaching supplier punchout URL" } });
      return NextResponse.json({ error: "We couldn't reach the supplier's shop. Please try again later" }, { status: 502 });
    }

    const responseXml = await response.text();
    const result = parsePunchOutSetupResponse(responseXml);

    if (result.ok === false) {
      const { statusCode, statusText } = result;
      await prisma.punchoutSession.update({ where: { id: session.id }, data: { status: "ERROR", errorMessage: `${statusCode}: ${statusText}` } });
      console.error("[punchout setup] refused:", statusCode, statusText);
      return NextResponse.json({ error: "The supplier's shop didn't let us in. Ask your Admin to check this catalog's connection details" }, { status: 502 });
    }

    await prisma.punchoutSession.update({ where: { id: session.id }, data: { startPageUrl: result.startPageUrl } });

    return NextResponse.json({ redirectUrl: result.startPageUrl });
  } catch (e) {
    return failed("punchout/[catalogId]/setup POST", e, "The supplier's shop couldn't be opened. Please try again");
  }
}
