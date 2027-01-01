import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { problem } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { tprmAccess } from "@/lib/tprm/access";
import { saveProfile } from "@/lib/tprm/assess";
import { FACTORS, type Profile } from "@/lib/tprm/exposure";

const schema = z.object({ ...Object.fromEntries(FACTORS.map(f => [f.key, z.enum(f.choices.map(c => c.value) as [string, ...string[]], { message: `Please answer: ${f.label}` })])), does: z.string().trim().max(500).optional() });

/** Says what a supplier does for us. Starts an assessment, or changes the draft that's open. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await tprmAccess();
  if ("error" in a) return a.error;
  const supplier = await prisma.supplier.findFirst({ where: { id: (await ctx.params).id, organizationId: a.org.id }, select: { id: true, name: true, organizationId: true, status: true } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (supplier.status === "BLOCKED" || supplier.status === "INACTIVE") return NextResponse.json({ error: "This supplier isn't in use, so there's nothing to assess" }, { status: 422 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const r = await saveProfile(supplier, parsed.data as unknown as Profile, a.profile);
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ id: r.id, exposure: r.exposure }, { status: 201 });
}
