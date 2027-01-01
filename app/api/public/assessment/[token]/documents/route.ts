import { NextRequest, NextResponse } from "next/server";
import { receiveDocument } from "@/lib/supplier-document";
import { byToken } from "@/lib/tprm/assess";
import { PROOF } from "@/lib/tprm/proof";

/** A supplier adds something that backs up their answers, such as a certificate. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const a = await byToken((await ctx.params).token);
  if (!a) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  if (a.status !== "SENT") return NextResponse.json({ error: "Your answers have been sent, so nothing more can be added" }, { status: 422 });
  const r = await receiveDocument(req, { id: a.supplierId, organizationId: a.organizationId, name: a.supplier.name }, new Set(PROOF.map(p => p.type)));
  return NextResponse.json(r.body, { status: r.status });
}
