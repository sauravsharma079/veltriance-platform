import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { problem } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { answersSchema } from "@/lib/tprm/answer-schema";
import { byToken, saveAnswers, submit, WITH } from "@/lib/tprm/assess";
import type { Level, Profile } from "@/lib/tprm/exposure";
import { PROOF } from "@/lib/tprm/proof";
import { questionsFor } from "@/lib/tprm/questions";
import type { Answers } from "@/lib/tprm/score";

const GONE = NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });

/** What a supplier sees through their private link: the questions and their own answers. Never how they're scored or what we think. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const a = await byToken((await ctx.params).token);
  if (!a) return GONE.clone();
  // "Anything else" may hold something a colleague filed about them, so those names stay inside.
  const docs = await prisma.supplierDocument.findMany({ where: { supplierId: a.supplierId, type: { in: PROOF.map(p => p.type).filter(t => t !== "OTHER") } }, orderBy: { createdAt: "desc" }, select: { id: true, type: true, name: true }, take: 30 });
  return NextResponse.json({
    organization: a.organization.name, supplier: a.supplier.name, due: a.dueDate, note: a.note, sent: a.status === "SUBMITTED" ? a.submittedAt : null, answers: a.answers,
    questions: questionsFor(a.profile as Profile, a.exposure as Level).map(({ id, area, text, help, good }) => ({ id, area, text, help, partly: good !== "NO" })), proof: PROOF.map(p => ({ ...p, files: docs.filter(d => d.type === p.type).map(d => d.name) })),
  }, { headers: { "Cache-Control": "no-store" } });
}

const schema = z.object({ action: z.enum(["save", "submit"]), answers: answersSchema });
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const a = await byToken((await ctx.params).token);
  if (!a) return GONE.clone();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const saved = await saveAnswers(a.id, parsed.data.answers as Answers, null);
  if (saved.ok === false) return NextResponse.json({ error: saved.error }, { status: saved.status });
  if (parsed.data.action === "save") return NextResponse.json({ ok: true });
  const r = await submit(await prisma.riskAssessment.findUniqueOrThrow({ where: { id: a.id }, include: WITH }), null, new URL(req.url).origin);
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true });
}
