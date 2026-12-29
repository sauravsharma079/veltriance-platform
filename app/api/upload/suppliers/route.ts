import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveUploadActor } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { supplierSideProblem } from "@/lib/contract-invites";
import { withNumber } from "@/lib/numbering";
import { errorMessage } from "@/lib/errors";
import { failed } from "@/lib/api-error";

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveUploadActor(req, "suppliers:write");
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { organizationId, userId, userName } = auth.actor;

    const { rows } = await req.json() as { rows: Record<string,string>[] };
    if (!Array.isArray(rows) || rows.length === 0)
      return NextResponse.json({ error: "No rows provided" }, { status: 400 });

    const results: { created:number; skipped:number; errors:string[] } = { created:0, skipped:0, errors:[] };

    for (const row of rows) {
      try {
        const name = (row.name || row.Name || row.NAME || "").trim();
        if (!name) { results.errors.push(`Row skipped: missing name`); continue; }
        const code = (row.code || row.Code || row.CODE || "").trim();
        const taxId = (row.taxId || row.tax_id || row.taxID || "").trim();

        if (code) {
          const existing = await prisma.supplier.findFirst({ where: { organizationId, code } });
          if (existing) { results.skipped++; results.errors.push(`Row "${name}" skipped: code ${code} already exists.`); continue; }
        }
        // Fuzzy duplicate detection: same tax ID, or a case-insensitive exact name match.
        if (taxId) {
          const byTax = await prisma.supplier.findFirst({ where: { organizationId, taxId } });
          if (byTax) { results.skipped++; results.errors.push(`Row "${name}" skipped: tax ID ${taxId} already belongs to "${byTax.name}".`); continue; }
        }
        const byName = await prisma.supplier.findFirst({ where: { organizationId, name: { equals: name, mode: "insensitive" } } });
        if (byName) { results.skipped++; results.errors.push(`Row "${name}" skipped: a supplier named "${byName.name}" already exists (possible duplicate).`); continue; }

        const contactEmail = (row.contactEmail || row.contact_email || row.email || "").trim() || null;
        const wrong = contactEmail ? await supplierSideProblem(organizationId, [contactEmail]) : null;
        if (wrong) { results.skipped++; results.errors.push(`Row "${name}" skipped: ${wrong}`); continue; }

        const add = (code: string) => prisma.supplier.create({ data: {
          organizationId, name, code, taxId: taxId || null,
          // Procurement importing its own list vouches for it. An integration can't: those go through onboarding.
          ...(auth.actor.source === "session" ? { status: "ACTIVE" as const, onboardingStage: "ACTIVE" as const, approvedAt: new Date() } : { status: "PENDING_APPROVAL" as const, onboardingStage: "REGISTRATION" as const }),
          category:     (row.category || row.Category || "").trim() || null,
          contactEmail,
          contactName:  (row.contactName || row.contact_name || row.contact || "").trim() || null,
          contactPhone: (row.contactPhone || row.contact_phone || row.phone || "").trim() || null,
          city:         (row.city || row.City || "").trim() || null,
          country:      (row.country || row.Country || "India").trim(),
          tier:         (row.tier || row.Tier || "Tier 2").trim(),
          paymentTerms: (row.paymentTerms || row.payment_terms || "Net 30").trim(),
          currency:     "INR",
          requestedById: userId,
        }});
        // A code from the file is used as it is; only our own are chosen again if taken.
        await (code ? add(code) : withNumber("SUPPLIER", organizationId, add));
        results.created++;
      } catch (e) {
        results.errors.push(`Row "${row.name}": ${errorMessage(e, "couldn't be saved")}`);
      }
    }

    await logAudit({ organizationId, userId: userId ?? undefined, userName,
      action: "UPLOADED", entity: "SUPPLIER",
      details: { created: results.created, skipped: results.skipped, total: rows.length } });

    return NextResponse.json(results);
  } catch (e) {
    return failed("upload/suppliers POST", e);
  }
}
