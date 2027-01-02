import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { setContract } from "@/lib/request-contract-choice";

const schema = z.object({ required: z.boolean(), reason: z.string().trim().max(500).default("") });

/** Asks for a signed contract on one request, or lets it go ahead without one. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "CONTRACTS" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const r = await setContract({ requisitionId: (await ctx.params).id, organizationId: a.org.id, actor: a.profile, ...parsed.data });
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true, sent: r.sent });
}
