import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { contractAccess } from "@/lib/contracts-access";

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string; sid: string }> }) {
  const a = await contractAccess();
  if ("error" in a) return a.error;
  const { id, sid } = await ctx.params;
  const contract = await prisma.contract.findFirst({ where: { id, organizationId: a.org.id }, select: { status: true } });
  if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!["DRAFT", "NEGOTIATION", "PENDING_APPROVAL"].includes(contract.status)) return NextResponse.json({ error: "Signatories can't be changed at this stage" }, { status: 422 });
  // Someone has already been asked to approve it, and couldn't without a signatory on each side.
  if (contract.status === "PENDING_APPROVAL") {
    const all = await prisma.contractSignatory.findMany({ where: { contractId: id }, select: { id: true, party: true } }), going = all.find(s => s.id === sid);
    if (going && all.filter(s => s.party === going.party).length === 1) return NextResponse.json({ error: "Each side needs at least one signatory while this is in approval. Add the other person first" }, { status: 422 });
  }
  const removed = await prisma.contractSignatory.deleteMany({ where: { id: sid, contractId: id } });
  if (removed.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ success: true });
}
