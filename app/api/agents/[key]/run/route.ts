import { NextRequest, NextResponse } from "next/server";
import { agentAccess } from "@/lib/agents/access";
import { getAgent } from "@/lib/agents/registry";
import { runAgent } from "@/lib/agents/runtime";
import { llmConfigured } from "@/lib/agents/llm";
import { hasModule } from "@/lib/licensing";
import { problem } from "@/lib/errors";
import { failed } from "@/lib/api-error";

// Contract drafting can take a couple of minutes on a free-tier model.
export const maxDuration = 300;

export async function POST(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const a = await agentAccess();
  if ("error" in a) return a.error;
  const def = getAgent((await ctx.params).key);
  if (!def) return NextResponse.json({ error: "Unknown agent" }, { status: 404 });
  if (!hasModule(a.org, def.module))
    return NextResponse.json({ error: `${def.title} isn't included in your license.`, code: "MODULE_NOT_LICENSED", module: def.module }, { status: 403 });
  if (!def.plan && !llmConfigured())
    return NextResponse.json({ error: "AI isn't set up on this site yet, so agents can't run" }, { status: 503 });
  let input: Record<string, unknown> | undefined;
  if (def.inputSchema) {
    const body = await req.json().catch(() => null);
    const parsed = def.inputSchema.safeParse(body?.input ?? {});
    if (!parsed.success) return NextResponse.json({ error: def.launch ? `${def.title} works on a specific item — ${def.launch.label.toLowerCase()}.` : (problem(parsed.error)) }, { status: 422 });
    input = parsed.data;
  }
  try {
    const run = await runAgent(def, a.org, { trigger: "MANUAL", input });
    return NextResponse.json({ run });
  } catch (e) {
    return failed("agents/[key]/run POST", e, "The agent couldn't run. Please try again in a few minutes", 409);
  }
}
