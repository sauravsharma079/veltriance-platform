import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { supplierAssist, supplierTurn } from "@/lib/supplier-assist";

export const maxDuration = 60;

/** Reads a description of a supplier into the form, and checks them against the ones on file. Nothing is saved. */
export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
    if ("error" in a) return a.error;
    const p = supplierTurn.safeParse(await req.json().catch(() => null));
    if (!p.success) return NextResponse.json({ error: problem(p.error) }, { status: 422 });
    if (p.data.text && !rateLimit(`supplier-assist:${a.profile.id}`, 30, 10 * 60_000).ok) return NextResponse.json({ error: "That's a lot at once. Wait a few minutes, or fill in the form yourself" }, { status: 429 });
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: a.profile.id }, select: { email: true } });
    return NextResponse.json(await supplierAssist(a.org, { role: a.profile.role, email }, p.data));
  } catch (e) { return failed("suppliers/assist POST", e, "I couldn't read that just now. Fill in the form yourself, or try again"); }
}
