import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { askForWorkspace } from "@/lib/workspace-signup";
import { errorDetail, problem, SORRY } from "@/lib/errors";

const schema = z.object({
  organizationName: z.string().trim().min(2, "Enter your company's name").max(120),
  name: z.string().trim().min(1, "Enter your name").max(120),
  email: z.string().trim().toLowerCase().email("Enter your full work email address").max(254),
});

/** Public. Asks for a new workspace: sends a confirmation email and creates nothing until it's been used (see confirm/route.ts). */
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const { organizationName, name, email } = parsed.data;
  try {
    const r = await askForWorkspace({ companyName: organizationName, personName: name, email, origin: req.nextUrl.origin });
    return r.sent === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true }, { status: 202 });
  } catch (e) {
    console.error("[organizations POST]", errorDetail(e));
    return NextResponse.json({ error: SORRY }, { status: 500 });
  }
}
