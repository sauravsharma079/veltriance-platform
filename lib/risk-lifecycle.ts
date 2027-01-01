import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { hasModule } from "@/lib/licensing";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";

const signedIn = { AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] };

/** Suppliers who came in without onboarding, such as from a spreadsheet, have never been rated. Returns how many now are. */
export async function rateUnrated(organizationId?: string): Promise<number> {
  const found = await prisma.supplier.findMany({
    where: { ...(organizationId && { organizationId }), riskLevel: null, status: { notIn: ["BLOCKED", "INACTIVE"] }, organization: { licensedModules: { has: "SUPPLIER_RISK" } } }, orderBy: { createdAt: "asc" }, take: 500,
    select: { id: true, organization: { select: { licensedModules: true, licenseExpiresAt: true } } },
  });
  const ids = found.filter(s => hasModule(s.organization, "SUPPLIER_RISK")).map(s => s.id);
  let rated = 0;
  for (let i = 0; i < ids.length; i += 5) rated += (await Promise.all(ids.slice(i, i + 5).map(id => recomputeAndSaveSupplierRisk(id).catch(e => { console.error("[risk-lifecycle] rating failed:", id, e); return null; })))).filter(Boolean).length;
  return rated;
}

/**
 * Risk is continuous, not a one-time gate: run daily, scoped to one org for tests. Four jobs,
 * each independent of the others so one failing never blocks the rest:
 *  - rate any supplier that never has been;
 *  - reassess every Active supplier whose reassessment is due, and tell Procurement/Admin when a
 *    tier gets worse;
 *  - escalate any open finding that's gone past its due date, once, not every day;
 *  - expire any approved exception whose time-box has run out.
 */
export async function runRiskLifecycle(now = new Date(), organizationId?: string) {
  const out = { rated: await rateUnrated(organizationId).catch(e => { console.error("[risk-lifecycle] rating failed:", e); return 0; }), reassessed: 0, worsened: 0, findingsEscalated: 0, exceptionsExpired: 0 };

  const due = await prisma.supplier.findMany({
    where: { ...(organizationId && { organizationId }), status: { notIn: ["BLOCKED", "INACTIVE"] }, nextReassessmentDue: { lte: now } },
    select: { id: true, name: true, riskLevel: true, organizationId: true },
  });
  for (const s of due) {
    const before = s.riskLevel;
    const breakdown = await recomputeAndSaveSupplierRisk(s.id).catch(e => { console.error("[risk-lifecycle] reassess failed:", s.id, e); return null; });
    if (!breakdown) continue;
    out.reassessed++;
    const order = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 } as const;
    if (before && order[breakdown.riskLevel] > order[(before as keyof typeof order) ?? "LOW"]) {
      out.worsened++;
      const staff = await prisma.user.findMany({ where: { organizationId: s.organizationId, role: { in: ["PROCUREMENT", "ADMIN"] }, ...signedIn }, select: { email: true, name: true }, take: 5 });
      await Promise.all(staff.map(u => sendEmail({ to: u.email, subject: `Reassessment: ${s.name} is now ${breakdown.riskLevel} risk`, text: `Hello ${u.name},\n\n${s.name}'s scheduled risk reassessment just ran: it moved from ${before} to ${breakdown.riskLevel}${breakdown.knockOut ? `.\n\n${breakdown.knockOut}` : breakdown.escalated ? `.\n\n${breakdown.escalated}` : "."}\n\nReview it on the supplier's page.` }).catch(() => {})));
    }
  }

  const overdueFindings = await prisma.riskFinding.findMany({
    where: { ...(organizationId && { organizationId }), status: { in: ["OPEN", "MITIGATING"] }, dueDate: { lte: now }, escalatedAt: null },
    include: { owner: { select: { email: true, name: true } }, supplier: { select: { name: true, organizationId: true } } },
  });
  for (const f of overdueFindings) {
    await prisma.riskFinding.update({ where: { id: f.id }, data: { escalatedAt: now } });
    out.findingsEscalated++;
    const ownerMgr = f.ownerId ? await prisma.user.findUnique({ where: { id: f.ownerId }, select: { managerId: true } }) : null;
    const toIds = [ownerMgr?.managerId].filter((x): x is string => !!x);
    const recipients = toIds.length
      ? await prisma.user.findMany({ where: { id: { in: toIds }, ...signedIn }, select: { email: true, name: true } })
      : await prisma.user.findMany({ where: { organizationId: f.supplier.organizationId, role: { in: ["PROCUREMENT", "ADMIN"] }, ...signedIn }, select: { email: true, name: true }, take: 3 });
    await Promise.all(recipients.map(u => sendEmail({ to: u.email, subject: `Overdue finding: ${f.supplier.name}`, text: `Hello ${u.name},\n\nA ${f.severity.toLowerCase()} finding on ${f.supplier.name} (${f.domain}) is past its due date${f.owner ? `, owned by ${f.owner.name}` : ""}:\n\n${f.description}\n\nPlease follow up.` }).catch(() => {})));
  }

  const expiring = await prisma.riskException.findMany({
    where: { ...(organizationId && { organizationId }), status: "APPROVED", expiresAt: { lte: now } },
    include: { requestedBy: { select: { email: true, name: true } }, supplier: { select: { name: true } } },
  });
  for (const e of expiring) {
    await prisma.riskException.update({ where: { id: e.id }, data: { status: "EXPIRED" } });
    out.exceptionsExpired++;
    if (e.domain) await recomputeAndSaveSupplierRisk(e.supplierId).catch(() => null);
    await sendEmail({ to: e.requestedBy.email, subject: `Risk exception expired: ${e.supplier.name}`, text: `Hello ${e.requestedBy.name},\n\nThe risk exception you requested for ${e.supplier.name} has expired. If the risk still needs accepting, request a new one.` }).catch(() => {});
  }

  return out;
}
