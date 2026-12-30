import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { describe, changes } from "@/lib/activity-words";
import { getAuditLogs, logAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { orgAccess } from "@/lib/org-access";

const MOST = 10_000;
/** A cell starting with one of these is run as a formula by spreadsheet programs, and names here are typed by other people. */
const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

/** The activity shown on the page, with the same filters, as a file. */
export async function GET(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"] });
    if ("error" in a) return a.error;
    const q = req.nextUrl.searchParams, logs = await getAuditLogs(a.org.id, { entity: q.get("entity") || undefined, action: q.get("action") || undefined, q: q.get("q") || undefined, limit: MOST });
    const rows = logs.map(l => { const m = l.request as { userName?: string; entity?: string; entityLabel?: string; action?: string }; return [l.createdAt.toISOString(), m.userName ?? "Ocriwa", describe(l), m.entity ?? "", m.action ?? "", m.entityLabel ?? "", changes(l).join("; ")].map(safe); });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "VIEWED", entity: "WORKSPACE", entityLabel: "the activity log", details: { rows: rows.length } });
    return new NextResponse("\uFEFF" + toCsv([["When (UTC)", "Who", "What happened", "Kind", "Action", "Record", "Changes"], ...rows]), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="activity-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" } });
  } catch (e) { return failed("audit/export GET", e); }
}
