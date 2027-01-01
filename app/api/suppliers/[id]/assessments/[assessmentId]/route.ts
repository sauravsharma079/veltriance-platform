import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { problem } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { tprmAccess } from "@/lib/tprm/access";
import { answersSchema } from "@/lib/tprm/answer-schema";
import { cancel, CHECKS, decide, recall, saveAnswers, saveCheck, send, submit, WITH } from "@/lib/tprm/assess";
import type { Answers } from "@/lib/tprm/score";
import { outsideWorkspace } from "@/lib/workspace-refs";

const level = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("send"), days: z.number().int().min(3).max(60).optional() }),
  z.object({ action: z.literal("back"), note: z.string().trim().min(3, "Please say what to look at again").max(1000) }),
  z.object({ action: z.literal("answers"), answers: answersSchema }),
  z.object({ action: z.literal("submit") }),
  z.object({ action: z.literal("check"), id: z.enum(CHECKS.map(c => c.id) as ["sanctions", ...("news" | "finances")[]]), result: z.enum(["CLEAR", "CONCERN"]).nullable(), note: z.string().trim().max(500).default("") }),
  z.object({ action: z.literal("decide"), decision: z.enum(["ACCEPTED", "CONDITIONS", "DECLINED"]), note: z.string().max(2000).default(""), tell: z.boolean().default(false), fix: z.array(z.object({ questionId: z.string().max(40), severity: level, dueDate: z.string().date(), ownerId: z.string().min(1).nullable().optional() })).max(60).default([]) }),
  z.object({ action: z.literal("recall") }), z.object({ action: z.literal("cancel") }),
]);

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; assessmentId: string }> }) {
  const a = await tprmAccess();
  if ("error" in a) return a.error;
  const { id, assessmentId } = await ctx.params, found = await prisma.riskAssessment.findFirst({ where: { id: assessmentId, supplierId: id, organizationId: a.org.id }, include: WITH });
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const d = parsed.data, origin = new URL(req.url).origin, me = a.profile;
  if (d.action === "decide") { const outside = await outsideWorkspace(a.org.id, { users: d.fix.map(f => f.ownerId) }); if (outside) return NextResponse.json({ error: outside }, { status: 422 }); }
  const r = d.action === "send" ? await send(found, { origin, days: d.days, by: me })
    : d.action === "back" ? (found.answeredById ? await recall(found, me) : await send(found, { origin, by: me, note: d.note }))
    : d.action === "answers" ? await saveAnswers(found.id, d.answers as Answers, me) : d.action === "submit" ? await submit(found, me, origin)
    : d.action === "check" ? await saveCheck(found, d.id, d.result, d.note, me) : d.action === "decide" ? await decide(found, d, me)
    : d.action === "recall" ? await recall(found, me) : await cancel(found, me);
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r);
}
