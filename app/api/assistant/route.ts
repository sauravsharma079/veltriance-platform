import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { answer } from "@/lib/assistant";
import { AREA_KEYS } from "@/lib/assistant/areas";
import { problem } from "@/lib/errors";
import { isLicenseExpired } from "@/lib/licensing";
import { orgAccess } from "@/lib/org-access";
import { rateLimit } from "@/lib/rate-limit";

export const maxDuration = 30;

const schema = z.object({
  q: z.string("Type a question first").trim().min(1, "Type a question first").max(1500, "That's too long. Ask it in a sentence or two"),
  path: z.string().max(300).default(""), tab: z.string().max(40).nullish(),
  // Only says which record "it" means. The record is looked up again under this person's own access.
  last: z.object({ area: z.enum(AREA_KEYS), record: z.object({ kind: z.enum(["request", "order", "invoice", "supplier", "sourcing", "contract"]), id: z.string().max(60) }).optional() }).nullish().catch(null),
  before: z.array(z.string().max(1500)).max(5).default([]),
});

export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
    if ("error" in a) return a.error;
    if (isLicenseExpired(a.org)) return NextResponse.json({ error: "Your workspace is paused until its plan is renewed" }, { status: 403 });
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    if (!rateLimit(`assistant:${a.profile.id}`, 60, 5 * 60_000).ok) return NextResponse.json({ error: "That's a lot of questions at once. Wait a few minutes, then ask again" }, { status: 429 });
    const { q, ...where } = parsed.data;
    return NextResponse.json(await answer(a.org, a.profile, { text: q, ...where }));
  } catch (e) { return failed("assistant POST", e, "I couldn't look that up just now. Please try again"); }
}
