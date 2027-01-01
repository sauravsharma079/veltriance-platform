import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { validateApiRequest } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { addFromApi, MAX_ROWS } from "@/lib/supplier-upload";

export const maxDuration = 60;

/** For other systems. They can't vouch for a supplier, so everyone added here starts in onboarding. People upload a list under Suppliers. */
export async function POST(req: NextRequest) {
  const a = await validateApiRequest(req, "suppliers:write");
  if ("error" in a) return NextResponse.json({ error: a.error }, { status: a.status });
  const rows = (await req.json().catch(() => null))?.rows as unknown;
  if (!Array.isArray(rows) || rows.length === 0 || rows.some(r => !r || typeof r !== "object")) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  if (rows.length > MAX_ROWS) return NextResponse.json({ error: `Send at most ${MAX_ROWS} rows at a time` }, { status: 422 });
  try {
    const checked = await addFromApi(a.ctx.organizationId, rows.map((cells, i) => ({ line: i + 1, cells })));
    const n = (r: string) => checked.filter(c => c.result === r).length;
    const results = { created: n("new"), ...(n("site") && { sites: n("site") }), skipped: n("duplicate"), errors: checked.filter(c => c.why).map(c => `Row ${c.line}${c.name ? ` "${c.name}"` : ""} skipped: ${c.why}`) };
    await logAudit({ organizationId: a.ctx.organizationId, userName: a.ctx.clientName, action: "UPLOADED", entity: "SUPPLIER", details: { created: results.created, ...(n("site") && { sites: n("site") }), skipped: results.skipped, total: rows.length } });
    return NextResponse.json(results);
  } catch (e) { return failed("upload/suppliers POST", e); }
}
