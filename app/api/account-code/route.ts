import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { problem } from "@/lib/errors";
import { moduleGuard } from "@/lib/licensing";
import { orgAccess } from "@/lib/org-access";
import { recode } from "@/lib/recode";

const schema = z.object({ on: z.enum(["request", "order", "invoice"]), id: z.string().min(1).max(64), lineId: z.string().max(64).nullish(), chartId: z.string().min(1, "Choose a chart of accounts").max(64), codes: z.record(z.string().max(4), z.string().max(200)) });

/** Corrects the account code of a request, an order or an invoice. */
export async function PATCH(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const blocked = moduleGuard(a.org, parsed.data.on === "invoice" ? "INVOICING" : "INTAKE_TO_PO");
    if (blocked) return blocked;
    const r = await recode({ organizationId: a.org.id, actor: a.profile, ...parsed.data });
    return NextResponse.json(r.json, { status: r.status });
  } catch (e) { return failed("account-code PATCH", e, "The account code couldn't be changed. Please try again"); }
}
