import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { usedBy } from "@/lib/settings-checks";
import { resolveUploadActor } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { errorMessage } from "@/lib/errors";
import { failed } from "@/lib/api-error";

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveUploadActor(req, "lookup_values:write");
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { organizationId, userId, userName } = auth.actor;

    const { rows } = await req.json() as { rows: Record<string,string>[] };
    if (!Array.isArray(rows) || rows.length === 0)
      return NextResponse.json({ error: "No rows" }, { status: 400 });

    const results = { created:0, updated:0, skipped:0, errors:[] as string[] };
    for (const row of rows) {
      try {
        const type  = (row.type  || row.Type  || "").trim().toUpperCase();
        const code  = (row.code  || row.Code  || "").trim().toUpperCase();
        const label = (row.label || row.Label || row.name || row.Name || "").trim();
        if (!type || !code || !label) { results.errors.push(`Row missing type/code/label`); continue; }
        const sort = parseInt(row.sortOrder || row.sort_order || "0") || 0;
        const existing = await prisma.lookup.findFirst({ where: { organizationId, type, code } });
        if (existing) {
          const user = existing.label !== label && await usedBy(organizationId, type, existing.label);
          if (user) { results.errors.push(`"${existing.label}" can't be renamed to "${label}" while ${user} depends on it`); continue; }
          await prisma.lookup.update({ where: { id: existing.id }, data: { label, sortOrder: sort || existing.sortOrder } });
          results.updated++;
        } else {
          const count = await prisma.lookup.count({ where: { organizationId, type } });
          await prisma.lookup.create({ data: { organizationId, type, code, label, sortOrder: sort || count+1, active: true } });
          results.created++;
        }
      } catch (e) { results.errors.push(`Row "${row.label || row.Label || row.code || row.Code || "?"}": ${errorMessage(e, "couldn't be saved")}`); }
    }
    await logAudit({ organizationId, userId: userId ?? undefined, userName,
      action: "UPLOADED", entity: "LOOKUP", details: results });
    return NextResponse.json(results);
  } catch (e) { return failed("upload/lookups POST", e); }
}
