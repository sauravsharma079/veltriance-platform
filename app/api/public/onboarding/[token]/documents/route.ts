import { NextRequest, NextResponse } from "next/server";
import { OPTIONAL_DOC_TYPES } from "@/lib/onboarding";
import { requirementsFor } from "@/lib/onboarding-requirements";
import { receiveDocument } from "@/lib/supplier-document";
import { supplierByPortalToken } from "@/lib/vendor-portal";

/** A vendor uploads a document against their own record. Same checks as the buyer-side upload. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const sup = await supplierByPortalToken((await ctx.params).token);
  if (!sup) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  if (sup.status !== "PENDING_APPROVAL") return NextResponse.json({ error: "Onboarding is closed, so documents can no longer be added." }, { status: 422 });
  const r = await receiveDocument(req, sup, new Set([...requirementsFor(sup.country).requiredDocs, ...OPTIONAL_DOC_TYPES]));
  return NextResponse.json(r.body, { status: r.status });
}
