import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { orgAccess } from "@/lib/org-access";
import { dropDraft, takeBack } from "@/lib/requisition-withdraw";

const schema = z.object({ /** A draft nobody needs any more. */ cancel: z.boolean().default(false) });

/** Takes a request back from approval so it can be changed, or cancels one that's still a draft. For whoever asked, or an Admin. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => ({})) ?? {});
  if (!parsed.success) return NextResponse.json({ error: "That didn't go through. Please try again" }, { status: 422 });
  const about = { requisitionId: (await ctx.params).id, organizationId: a.org.id, actor: a.profile };
  const r = parsed.data.cancel ? await dropDraft(about) : await takeBack({ ...about, origin: req.nextUrl.origin });
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true });
}
