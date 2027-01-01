import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { openWorkspace, SignupProblem } from "@/lib/workspace-signup";
import { errorDetail, errorMessage, problem } from "@/lib/errors";

const schema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(8, "Choose a password of at least 8 characters").max(72, "Choose a password of 72 characters or fewer"),
  currency: z.string().regex(/^[A-Z]{3}$/).default("USD"),
});

/** Public. The link from the confirmation email, with the password they chose: opens the workspace. */
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  try { return NextResponse.json(await openWorkspace({ ...parsed.data, origin: req.nextUrl.origin }), { status: 201 }); }
  catch (e) {
    if (!(e instanceof SignupProblem)) console.error("[organizations confirm]", errorDetail(e));
    return NextResponse.json({ error: errorMessage(e, "Your workspace couldn't be opened. Please try again") }, { status: e instanceof SignupProblem ? 409 : 500 });
  }
}
