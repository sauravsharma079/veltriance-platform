import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { workspaceCurrency } from "@/lib/intake/assist";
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
    const currency = await workspaceCurrency(organizationId);
    let seatsLeft = (await seatUsage(organizationId)).remaining;

    for (const row of rows) {
      try {
        const name  = (row.name  || row.Name  || "").trim();
        const email = (row.email || row.Email || "").trim().toLowerCase();
        if (!name || !email) { results.errors.push("Row skipped: name and email required"); continue; }
        if (!z.email().safeParse(email).success) { results.errors.push(`"${email}" is not a valid email`); continue; }

        const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { organizationId: true } });
        if (existing?.organizationId === organizationId) { results.skipped++; continue; }
        if (existing) { results.errors.push(`"${email}" already belongs to an Ocriwa account`); continue; }

        if (seatsLeft <= 0) { results.errors.push(`"${email}": seat limit reached — no more users can be added`); continue; }

        const rawRole = (row.role || row.Role || "REQUESTOR").trim().toUpperCase();
        const role = rawRole === "REQUESTER" ? "REQUESTOR" : rawRole || "REQUESTOR";
        if (!VALID_ROLES.includes(role)) { results.errors.push(`"${email}": "${rawRole}" isn't a role. Use Requester, Approver, Procurement or Admin`); continue; }
        // A connected system may add people, but only an Admin can make another Admin.
        if (role === "ADMIN" && auth.actor.source === "api") { results.errors.push(`"${email}": an Admin can only be added by another Admin, in Settings`); continue; }

        await prisma.user.create({
          data: {
            organizationId, name, email, role: role as Role, currency,
            inviteStatus: "PENDING",
            department: (row.department || row.Department || "").trim() || null,
            jobTitle:   (row.jobTitle   || row.job_title  || row.title || "").trim() || null,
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
