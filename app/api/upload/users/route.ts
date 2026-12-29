import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { seatUsage } from "@/lib/licensing";
import { resolveUploadActor } from "@/lib/api-auth";
import { errorMessage } from "@/lib/errors";
import { logAudit } from "@/lib/audit";
import { failed } from "@/lib/api-error";

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveUploadActor(req, "users:write");
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { organizationId, userId, userName } = auth.actor;

    const { rows } = await req.json() as { rows: Record<string,string>[] };
    if (!Array.isArray(rows) || rows.length === 0)
      return NextResponse.json({ error: "No rows" }, { status: 400 });

    const results = { created: 0, skipped: 0, errors: [] as string[] };
    const VALID_ROLES = ["ADMIN","PROCUREMENT","APPROVER","REQUESTOR"];
    let seatsLeft = (await seatUsage(organizationId)).remaining;

    for (const row of rows) {
      try {
        const name  = (row.name  || row.Name  || "").trim();
        const email = (row.email || row.Email || "").trim().toLowerCase();
        if (!name || !email) { results.errors.push("Row skipped: name and email required"); continue; }
        if (!email.includes("@")) { results.errors.push(`"${email}" is not a valid email`); continue; }

        const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { organizationId: true } });
        if (existing?.organizationId === organizationId) { results.skipped++; continue; }
        if (existing) { results.errors.push(`"${email}" already belongs to a Veltriance account`); continue; }

        if (seatsLeft <= 0) { results.errors.push(`"${email}": seat limit reached — no more users can be added`); continue; }

        const rawRole = (row.role || row.Role || "REQUESTOR").trim().toUpperCase();
        const role = VALID_ROLES.includes(rawRole) ? rawRole : "REQUESTOR";

        await prisma.user.create({
          data: {
            organizationId, name, email, role: role as any,
            inviteStatus: "PENDING",
            department: (row.department || row.Department || "").trim() || null,
            jobTitle:   (row.jobTitle   || row.job_title  || row.title || "").trim() || null,
            authId: "pending_" + email.replace(/[^a-z0-9]/g, "_") + "_" + Date.now(),
          },
        });
        results.created++;
        seatsLeft--;
      } catch (e) {
        results.errors.push(`"${row.name || row.email}": ${errorMessage(e, "couldn't be saved")}`);
      }
    }
    await logAudit({ organizationId, userId: userId ?? undefined, userName, action: "UPLOADED", entity: "USER", details: { created: results.created, skipped: results.skipped, total: rows.length } });
    return NextResponse.json(results);
  } catch (e) {
    return failed("upload/users POST", e);
  }
}
