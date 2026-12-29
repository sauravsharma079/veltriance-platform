import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";


const schema = z.object({ subject: z.string().trim().max(200).optional(), body: z.string().trim().min(1).max(5000) });

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const ctx = await supplierAccess(id, "edit");
  if ("error" in ctx) return ctx.error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Write a message first" }, { status: 422 });
  const msg = await prisma.supplierMessage.create({
    data: { supplierId: id, fromPortal: false, senderName: ctx.profile.name, ...p.data },
  });
  return NextResponse.json({ message: msg }, { status: 201 });
}
