import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { problem } from "@/lib/errors";
import { intakeAccess } from "@/lib/intake/access";
import { prepareRequest, requestSchema, submitRequest } from "@/lib/intake/submission";

/** Submits a finished request, from the form or the assistant. */
export async function POST(req: NextRequest) {
  try {
    const a = await intakeAccess();
    if (a.error) return a.error;
    const parsed = requestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const ready = await prepareRequest(a.org, a.profile, parsed.data);
    if (ready.ok === false) return NextResponse.json({ error: ready.error, code: ready.code }, { status: ready.status });
    const done = await submitRequest(a.org, a.profile, ready.request, req.nextUrl.origin);
    if (done.ok === false) return NextResponse.json({ error: done.error }, { status: done.status });
    const { decision } = ready.request.plan;
    return NextResponse.json({ requisition: done.requisition, policy: { first: done.first, autoApproved: decision.autoApproved, requireSourcing: decision.requireSourcing, flags: decision.flags, notes: decision.notes } }, { status: 201 });
  } catch (e) { return failed("intake/submit POST", e, "Your request couldn't be submitted. Please try again"); }
}
