import { ago, moneyShort } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { coverage, DOMAIN_WEIGHTS, type RiskBreakdown } from "@/lib/supplier-risk";
import { spendBySupplier } from "@/lib/supplier-table";
import { OPEN } from "@/lib/tprm/assess";
import { standing } from "@/lib/tprm/standing";

const STEP = { id: true, status: true, dueDate: true, createdById: true, createdAt: true, submittedAt: true, sentAt: true, decision: true, decidedAt: true, decidedByName: true, answeredByName: true, exposure: true };
/** Every supplier in use, with what's known about their risk. */
export async function riskRegister(organizationId: string, currency: string) {
  const [suppliers, spend] = await Promise.all([
    prisma.supplier.findMany({
      where: { organizationId, status: { in: ["ACTIVE", "PENDING_APPROVAL"] } }, orderBy: { name: "asc" }, take: 3000,
      select: { id: true, name: true, category: true, status: true, country: true, exposure: true, riskLevel: true, riskScore: true, riskBreakdown: true, riskReviewDue: true, riskAssessments: { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 4, select: STEP }, riskFindings: { where: { status: { not: "CLOSED" } }, select: { severity: true, dueDate: true } } },
    }), spendBySupplier(organizationId),
  ]);
  const now = new Date();
  return suppliers.map(({ riskBreakdown, riskAssessments: all, riskFindings: problems, ...s }) => {
    const b = riskBreakdown as unknown as RiskBreakdown | null, open = all.find(a => OPEN.includes(a.status)) ?? null, last = all.find(a => a.status === "DECIDED") ?? null;
    return { ...s, areas: b?.domains ?? [], checked: s.riskLevel && b ? coverage(b) : null, open, last, stands: standing(open, last, now), problems: problems.length, late: problems.filter(p => p.dueDate && p.dueDate < now).length, spend: spend.get(s.id)?.find(x => x.currency === currency)?.amount ?? 0 };
  });
}
export type RiskRow = Awaited<ReturnType<typeof riskRegister>>[number];

/** The average of each area over the suppliers it's been checked for, worst first. */
export function areaAverages(rows: Pick<RiskRow, "areas">[]) {
  return Object.keys(DOMAIN_WEIGHTS).map(area => {
    const scores = rows.flatMap(r => r.areas.filter(a => a.domain === area).map(a => a.score));
    return { area, average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null, suppliers: scores.length, high: scores.filter(s => s >= 50).length };
  }).sort((a, b) => (b.average ?? -1) - (a.average ?? -1));
}

/** What someone has to do, most pressing first. */
export function toDo(rows: RiskRow[], currency: string) {
  const at = (r: RiskRow) => `/dashboard/risk/${r.id}`, out: { key: string; do: string; name: string; why: string; href: string; bad?: boolean }[] = [];
  for (const r of rows) if (r.stands.key === "answered") out.push({ key: `a${r.id}`, do: "Review", name: r.name, why: `Answered ${r.open?.submittedAt ? ago(r.open.submittedAt) : ""}`, href: `${at(r)}?tab=assessment` });
  for (const r of rows) if (r.late) out.push({ key: `p${r.id}`, do: "Chase", name: r.name, why: `${r.late} problem${r.late === 1 ? "" : "s"} past the date to fix ${r.late === 1 ? "it" : "them"}`, href: `${at(r)}?tab=problems`, bad: true });
  for (const r of rows) if (r.stands.key === "late") out.push({ key: `l${r.id}`, do: "Chase", name: r.name, why: r.stands.text, href: `${at(r)}?tab=assessment`, bad: true });
  for (const r of rows) if (r.stands.key === "review") out.push({ key: `r${r.id}`, do: "Send", name: r.name, why: "Time for their next review. Last time's answers are filled in", href: `${at(r)}?tab=assessment` });
  for (const r of rows) if (r.stands.key === "draft") out.push({ key: `d${r.id}`, do: "Finish", name: r.name, why: `Started ${r.open ? ago(r.open.createdAt) : ""}, not sent yet`, href: `${at(r)}?tab=assessment` });
  // Nobody has said what these do for us. The ones we spend most with come first.
  for (const r of rows.filter(x => x.stands.key === "none").sort((a, b) => b.spend - a.spend).slice(0, 8)) out.push({ key: `n${r.id}`, do: "Assess", name: r.name, why: r.spend ? `Never assessed, and ${moneyShort(r.spend, currency)} has been ordered from them` : "Never assessed", href: `${at(r)}?tab=assessment` });
  return out;
}
