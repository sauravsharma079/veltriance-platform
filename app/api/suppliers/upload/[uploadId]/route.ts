import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { orgAccess } from "@/lib/org-access";
import { decideUpload } from "@/lib/supplier-upload";

export const maxDuration = 60;

const schema = z.object({ approve: z.boolean(), reason: z.string().trim().max(500).optional() });

/** Approves or turns down a waiting list of suppliers. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ uploadId: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  try {
    const r = await decideUpload({ org: a.org, actor: a.profile, uploadId: (await ctx.params).uploadId, ...p.data });
    return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r.value);
  } catch (e) { return failed("suppliers/upload/[uploadId] POST", e); }
}
