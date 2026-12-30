import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { look } from "@/lib/assistant";
import { orgAccess } from "@/lib/org-access";

export async function GET(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
    if ("error" in a) return a.error;
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 1500);
    if (!q) return NextResponse.json({ error: "Type a question first" }, { status: 422 });
    return NextResponse.json(await look(a.org, a.profile, q, { suppliers: req.nextUrl.searchParams.get("on") === "suppliers", supplier: req.nextUrl.searchParams.get("supplier") }));
  } catch (e) { return failed("assistant GET", e, "I couldn't look that up just now. Please try again"); }
}
