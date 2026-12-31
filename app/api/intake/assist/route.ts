import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { answer } from "@/lib/assistant";
import { asksInstead } from "@/lib/assistant/understand";
import { problem } from "@/lib/errors";
import { assist, turnSchema } from "@/lib/intake/assist";
import { intakeAccess } from "@/lib/intake/access";
import { rateLimit } from "@/lib/rate-limit";

export const maxDuration = 60;

/** One turn of the conversation that writes a request. Nothing is saved: the page keeps the draft until it's submitted. */
export async function POST(req: NextRequest) {
  try {
    const a = await intakeAccess();
    if (a.error) return a.error;
    const parsed = turnSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    if (parsed.data.message && !rateLimit(`intake-assist:${a.profile.id}`, 40, 10 * 60_000).ok) return NextResponse.json({ error: "That's a lot of messages at once. Wait a few minutes, or use the form" }, { status: 429 });
    const { message, ...turn } = parsed.data;
    // "Where's my last request?" in the middle of writing one gets its answer, and the draft stays as it was.
    if (message && asksInstead(message, !!turn.draft?.lines.length)) {
      const [found, reply] = await Promise.all([answer(a.org, a.profile, { text: message, path: "/dashboard/intake" }), assist(a.org, a.profile, { ...turn, choice: undefined })]);
      return NextResponse.json({ ...reply, notes: [], answer: found });
    }
    return NextResponse.json(await assist(a.org, a.profile, parsed.data));
  } catch (e) { return failed("intake/assist POST", e, "I couldn't work that out just now. Please try again"); }
}
