import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { problem } from "@/lib/errors";
import { intakeAccess } from "@/lib/intake/access";
import { previewOf } from "@/lib/intake/preview";
import { prepareRequest, requestSchema } from "@/lib/intake/submission";

/** What would happen if this request were submitted now. Saves nothing. */
export async function POST(req: NextRequest) {
  try {
    const a = await intakeAccess();
    if (a.error) return a.error;
    const parsed = requestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const ready = await prepareRequest(a.org, a.profile, parsed.data);
    if (ready.ok === false) return NextResponse.json({ error: ready.error, code: ready.code }, { status: ready.status });
    return NextResponse.json({ preview: await previewOf(a.org, a.profile, ready.request) });
  } catch (e) { return failed("intake/preview POST", e, "We couldn't check this just now. Please try again"); }
}
