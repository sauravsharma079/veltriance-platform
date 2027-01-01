import { areaResults, type Answers, type Checks, type Review } from "@/lib/tprm/score";
import type { Level, Profile } from "@/lib/tprm/exposure";
import { CHECKS, notRelevant } from "@/lib/tprm/questions";
import { tellErp } from "@/lib/erp/keep";
import { prisma } from "@/lib/prisma";
import type { Supplier, SupplierOnboardingProfile, SupplierDocument } from "@prisma/client";
import { DOC_TYPE_LABELS, requirementsFor } from "@/lib/onboarding-requirements";

// Deterministic, explainable risk scoring across the eleven domains of the Ocriwa supplier risk
// framework (aligned to ISO 31000 / ISO 37001 / ISO 27001-27036 / NIST CSF / OECD Due Diligence
// Guidance — see docs/PLATFORM_GAP_ANALYSIS.md for the full design). No black-box ML call, no
// fabricated numbers: a domain is only scored from a real signal in this database, and is listed as
// `unscored` with the reason otherwise — connecting a sanctions-screening, cyber-rating, ESG or
// adverse-media provider turns each one on without changing this shape.
//
// riskScore is 0-100 where HIGHER = riskier. complianceScore (unchanged, separate) is 0-100 where
// HIGHER = more complete/compliant paperwork — a readiness measure, not a risk domain.

// Illustrative starter list only — not a substitute for a licensed sanctions/embargo screening
// provider (OFAC SDN, UN, EU consolidated lists, etc). See `sanctionsConfirmed` for the real control.
const HIGH_RISK_COUNTRIES = new Set(["North Korea", "Iran", "Syria", "Cuba", "Russia", "Belarus", "Myanmar"]);

export type RiskDomain = { domain: string; score: number; weight: number; rationale: string[] };
export type DueDiligenceLevel = "BASIC" | "STANDARD" | "ENHANCED" | "ENHANCED_AUDIT";
export type RiskBreakdown = {
  computedAt: string;
  riskScore: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  complianceScore: number;
  domains: RiskDomain[];
  unscored: { domain: string; reason: string }[];
  /** Areas that don't apply to what this supplier does for us, so they neither help nor hurt. */
  notRelevant?: { domain: string; reason: string }[];
  dueDiligenceLevel: DueDiligenceLevel;
  reassessmentMonths: number;
  knockOut: string | null; // reason the tier was forced, independent of the computed score
  escalated: string | null; // reason the tier was raised above what the computed score alone gives
};

/** How much of the picture a rating rests on. A low rating from very little is not the same as a low rating. */
export const coverage = (b: Pick<RiskBreakdown, "domains" | "unscored">) => `${b.domains.length} of ${b.domains.length + b.unscored.length} areas checked`;

/** The eleven domains and their global-default weights (sum to 1.0). Tenant-configurable later;
 *  a platform floor keeps Sanctions and InfoSec from being configured away to zero. */
export const DOMAIN_WEIGHTS: Record<string, number> = {
  "Sanctions & compliance": 0.20,
  "Anti-bribery & corruption": 0.10,
  "Financial": 0.10,
  "Operational & business continuity": 0.08,
  "Information security & cyber": 0.15,
  "Data privacy": 0.12,
  "ESG & human rights": 0.08,
  "Legal & regulatory": 0.05,
  "Geopolitical & country": 0.05,
  "Reputational": 0.04,
  "Concentration & fourth-party": 0.03,
};

function levelFor(score: number): RiskBreakdown["riskLevel"] {
  if (score >= 75) return "CRITICAL";
  if (score >= 50) return "HIGH";
  if (score >= 25) return "MEDIUM";
  return "LOW";
}

/** Due-diligence depth, reassessment cadence and (for display) the approvers each tier expects.
 *  Matches the design's default SLA table — tenant-configurable later, platform defaults for now. */
export function ddLevelFor(level: RiskBreakdown["riskLevel"]): { level: DueDiligenceLevel; label: string; reassessmentMonths: number } {
  switch (level) {
    case "LOW": return { level: "BASIC", label: "Basic", reassessmentMonths: 36 };
    case "MEDIUM": return { level: "STANDARD", label: "Standard", reassessmentMonths: 24 };
    case "HIGH": return { level: "ENHANCED", label: "Enhanced", reassessmentMonths: 12 };
    case "CRITICAL": return { level: "ENHANCED_AUDIT", label: "Enhanced + audit evidence", reassessmentMonths: 6 };
  }
}

const FLOOR: Record<string, number> = { LOW: 25, MEDIUM: 45, HIGH: 65, CRITICAL: 85 };
/** Adds what the assessment found, what we checked ourselves and any open problem to the areas. Returns the areas that don't apply. */
function applyReview(domains: RiskDomain[], unscored: { domain: string; reason: string }[], more: Parameters<typeof computeSupplierRisk>[3] & object): { domain: string; reason: string }[] {
  const put = (domain: string, score: number, rationale: string[], instead = false) => {
    const at = domains.find(d => d.domain === domain), gone = unscored.findIndex(u => u.domain === domain);
    if (gone >= 0) unscored.splice(gone, 1);
    if (!at) domains.push({ domain, score, weight: DOMAIN_WEIGHTS[domain], rationale });
    else { at.score = instead ? score : Math.max(at.score, score); at.rationale = instead ? rationale : [...rationale, ...at.rationale]; }
  };
  const skipped: { domain: string; reason: string }[] = [], r = more.review;
  if (r) {
    // The full questions replace the two or three asked at onboarding about the same thing.
    for (const a of areaResults(r)) put(a.area, a.score, a.rationale, a.area === "Anti-bribery & corruption" || a.area === "Information security & cyber");
    for (const c of CHECKS) { const x = r.checks[c.id]; if (x) put(c.area, x.result === "CONCERN" ? c.score : 5, [`${x.result === "CONCERN" ? c.concern : c.clear}${x.by ? `, checked by ${x.by}` : ""}.${x.note ? ` ${x.note}` : ""}`]); }
    for (const u of [...unscored]) { const why = notRelevant(u.domain, r.profile); if (why) { unscored.splice(unscored.indexOf(u), 1); skipped.push({ domain: u.domain, reason: why }); } }
  }
  for (const p of more.problems ?? []) {
    if (!(p.domain in DOMAIN_WEIGHTS)) continue;
    const ok = more.accepted?.includes(p.domain);
    put(p.domain, ok ? 0 : FLOOR[p.severity] ?? 25, [ok ? `Known problem, accepted for now: ${p.description}` : `Open problem: ${p.description}`]);
  }
  return skipped;
}

export function computeSupplierRisk(
  supplier: Omit<Supplier, "portalTokenHash">,
  profile: SupplierOnboardingProfile | null,
  documents: SupplierDocument[],
  /** The latest finished assessment, and what's on record against them. */
  more: { review?: Review | null; problems?: { domain: string; severity: string; description: string }[]; accepted?: string[] } = {},
): RiskBreakdown {
  const domains: RiskDomain[] = [];
  const unscored: { domain: string; reason: string }[] = [];
  const decl = (profile?.riskDeclarations as Record<string, boolean> | null) ?? null;
  const byType = new Map(documents.map(d => [d.type, d]));
  const requiredDocTypes = requirementsFor(supplier.country).requiredDocs;

  // ── 1. Sanctions & compliance (20%) — illustrative watchlist only; the real control is the
  //      sanctionsConfirmed knock-out below, which overrides this score entirely when set. ──
  const sanctionsRationale: string[] = [];
  let sanctions = 5;
  if (!supplier.country) { sanctions = 15; sanctionsRationale.push("Country not on file — sanctions exposure can't be assessed."); }
  else if (HIGH_RISK_COUNTRIES.has(supplier.country)) { sanctions = 60; sanctionsRationale.push(`${supplier.country} appears on the basic high-risk/embargoed-country watchlist — illustrative only, not a licensed OFAC/EU/UN screen.`); }
  else sanctionsRationale.push(`${supplier.country} not on the basic watchlist (illustrative screen only — connect a licensed sanctions provider for real coverage).`);
  domains.push({ domain: "Sanctions & compliance", score: sanctions, weight: DOMAIN_WEIGHTS["Sanctions & compliance"], rationale: sanctionsRationale });

  // ── 2. Anti-bribery & corruption (10%) — self-declared only; nothing else in this schema speaks to it. ──
  if (decl) {
    const r: string[] = [];
    let score = 0;
    if (decl.hasAntiBriberyPolicy === false) { score = 55; r.push("Supplier declared no formal anti-bribery / anti-corruption policy."); }
    else r.push("Supplier declared a formal anti-bribery / anti-corruption policy.");
    domains.push({ domain: "Anti-bribery & corruption", score, weight: DOMAIN_WEIGHTS["Anti-bribery & corruption"], rationale: r });
  } else {
    unscored.push({ domain: "Anti-bribery & corruption", reason: "supplier hasn't completed the onboarding risk questionnaire yet" });
  }

  // ── 3. Financial (10%) — tax ID, bank details and format-validation failures on file. A real
  //      credit/liquidity signal needs a connected credit bureau; this is what's verifiable today. ──
  const financialRationale: string[] = [];
  let financial = 0;
  const hasTaxId = !!(supplier.taxId || profile?.panNumber || profile?.gstNumber);
  if (!hasTaxId) { financial += 40; financialRationale.push("No tax ID on file."); }
  const hasBank = !!(supplier.bankAccountNumber || profile?.accountNumber);
  if (!hasBank) { financial += 30; financialRationale.push("No bank account on file."); }
  const invalidFields = Object.entries((profile?.validation as Record<string, { valid: boolean }> | null) ?? {}).filter(([, r]) => r && r.valid === false);
  if (invalidFields.length > 0) { financial += 30; financialRationale.push(`${invalidFields.length} tax/bank field(s) failed format validation: ${invalidFields.map(([k]) => k).join(", ")}.`); }
  if (financialRationale.length === 0) financialRationale.push("Tax ID and bank details on file, no validation failures.");
  domains.push({ domain: "Financial", score: Math.min(100, financial), weight: DOMAIN_WEIGHTS["Financial"], rationale: financialRationale });

  // ── 4. Operational & business continuity (8%) — performance history plus self-declared
  //      insurance and BCP/DR coverage. Scored from whichever of those two sources exist. ──
  const opRationale: string[] = [];
  let operational = 10;
  const metrics: [string, number | null][] = [
    ["on-time delivery", supplier.onTimeDelivery], ["quality score", supplier.qualityScore],
    ["invoice accuracy", supplier.invoiceAccuracy], ["responsiveness", supplier.responsivenessScore],
  ];
  const weakMetrics = metrics.filter(([, v]) => v != null && v < 60);
  if (weakMetrics.length > 0) { operational += weakMetrics.length * 15; opRationale.push(`Below-threshold performance: ${weakMetrics.map(([n, v]) => `${n} ${v}`).join(", ")}.`); }
  const hasHistory = metrics.some(([, v]) => v != null);
  const ageDays = (Date.now() - supplier.createdAt.getTime()) / 86_400_000;
  if (!hasHistory && ageDays < 90) { operational += 15; opRationale.push("New to you, with no track record yet."); }
  if (decl) {
    if (decl.hasInsurance === false) { operational += 20; opRationale.push("Supplier declared no business/liability insurance."); }
    if (decl.hasBCP === false) { operational += 15; opRationale.push("Supplier declared no business continuity / disaster recovery plan."); }
  } else opRationale.push("Insurance and business-continuity declarations not yet on file.");
  if (opRationale.length === 0) opRationale.push("No operational red flags.");
  domains.push({ domain: "Operational & business continuity", score: Math.min(100, operational), weight: DOMAIN_WEIGHTS["Operational & business continuity"], rationale: opRationale });

  // ── 5. Information security & cyber (15%) — unscored by default; a verified ISO 27001
  //      certificate on file gives a partial, favourable signal until a cyber-rating provider
  //      (BitSight, SecurityScorecard) is connected for the real, continuous version of this. ──
  const isoDoc = byType.get("ISO_CERTIFICATE");
  if (isoDoc?.status === "VERIFIED") {
    domains.push({ domain: "Information security & cyber", score: 20, weight: DOMAIN_WEIGHTS["Information security & cyber"], rationale: ["A verified ISO 27001 (or equivalent) certificate is on file.", "Partial signal only — connect a cyber-rating provider for a continuous, independent assessment."] });
  } else if (isoDoc?.status === "REJECTED" || isoDoc?.status === "EXPIRED" || (isoDoc?.expiryDate && isoDoc.expiryDate < new Date())) {
    domains.push({ domain: "Information security & cyber", score: 60, weight: DOMAIN_WEIGHTS["Information security & cyber"], rationale: [`The security certificate on file is ${isoDoc.status === "REJECTED" ? "rejected" : "expired"} — a current one hasn't been reverified.`, "Partial signal only — connect a cyber-rating provider for a continuous, independent assessment."] });
  } else {
    unscored.push({ domain: "Information security & cyber", reason: "requires a connected cyber-risk rating provider (e.g. BitSight, SecurityScorecard), or a verified ISO 27001/SOC 2 certificate on file" });
  }

  // ── 6. Data privacy (12%) — unscored until a privacy questionnaire and DPA-acceptance flow exist. ──
  unscored.push({ domain: "Data privacy", reason: "requires a data-privacy questionnaire and DPA-acceptance record" });

  // ── 7. ESG & human rights (8%) — unscored until an ESG rating provider (e.g. EcoVadis) is connected. ──
  unscored.push({ domain: "ESG & human rights", reason: "requires a connected ESG data provider (e.g. EcoVadis) or a modern-slavery questionnaire" });

  // ── 8. Legal & regulatory (5%) — required-document completeness (missing/rejected/expired
  //      regulatory filings) plus a self-declared pending-litigation flag. ──
  const legalRationale: string[] = [];
  let legal = 0;
  const missing = requiredDocTypes.filter(t => !byType.has(t));
  if (missing.length > 0) { legal += missing.length * 15; legalRationale.push(`Documents not on file yet: ${missing.map(m => DOC_TYPE_LABELS[m] ?? m).join(", ")}.`); }
  const rejected = documents.filter(d => d.status === "REJECTED");
  if (rejected.length > 0) { legal += rejected.length * 12; legalRationale.push(`${rejected.length} document(s) rejected.`); }
  const expired = documents.filter(d => d.status === "EXPIRED" || (d.expiryDate && d.expiryDate < new Date()));
  if (expired.length > 0) { legal += expired.length * 15; legalRationale.push(`${expired.length} document(s) expired.`); }
  const pending = documents.filter(d => d.status === "PENDING");
  if (pending.length > 0) { legal += pending.length * 4; legalRationale.push(`${pending.length} document(s) awaiting verification.`); }
  if (decl?.hasLegalDisputes === true) { legal += 30; legalRationale.push("Supplier declared pending legal disputes or regulatory action."); }
  if (legalRationale.length === 0) legalRationale.push("All required documents present and verified; no declared legal disputes.");
  domains.push({ domain: "Legal & regulatory", score: Math.min(100, legal), weight: DOMAIN_WEIGHTS["Legal & regulatory"], rationale: legalRationale });

  // ── 9. Geopolitical & country (5%) ──
  const geoRationale: string[] = [];
  let geo = 5;
  if (!supplier.country) { geo = 15; geoRationale.push("Country not on file — geopolitical exposure can't be assessed."); }
  else if (HIGH_RISK_COUNTRIES.has(supplier.country)) { geo = 50; geoRationale.push(`${supplier.country} is on the basic high-risk watchlist used above.`); }
  else geoRationale.push(`${supplier.country} not flagged as geopolitically high-risk (illustrative only — connect a country-risk index for real coverage).`);
  domains.push({ domain: "Geopolitical & country", score: geo, weight: DOMAIN_WEIGHTS["Geopolitical & country"], rationale: geoRationale });

  // ── 10. Reputational (4%) — unscored until adverse-media monitoring is connected. ──
  unscored.push({ domain: "Reputational", reason: "requires connected adverse-media / news screening" });

  // ── 11. Concentration & fourth-party (3%) — from the business-critical/single-source flag. ──
  const concRationale: string[] = [];
  const concScore = supplier.businessCritical ? 70 : 10;
  concRationale.push(supplier.businessCritical
    ? "Flagged business-critical / single-source for a function the organisation depends on."
    : "Not flagged as business-critical or single-source.");
  domains.push({ domain: "Concentration & fourth-party", score: concScore, weight: DOMAIN_WEIGHTS["Concentration & fourth-party"], rationale: concRationale });

  // ── Combine: weighted_avg lands in [1,5] once every domain is on a 1–5 scale; here each domain
  //    is already 0–100, so this composite instead normalises the 0–100 weighted average directly
  //    over only the SCORED domains' weights, which is equivalent and avoids a second rescale. ──
  const skipped = applyReview(domains, unscored, more);

  const scoredWeight = domains.reduce((s, d) => s + d.weight, 0);
  let riskScore = Math.round(domains.reduce((s, d) => s + d.score * d.weight, 0) / scoredWeight);

  // ── Escalation rule: 2+ of the three severity-sensitive domains scoring high, on a flagged
  //    business-critical supplier, raises the floor to Critical even when the composite doesn't. ──
  let escalated: string | null = null;
  const severityDomains = ["Information security & cyber", "Data privacy", "Operational & business continuity"];
  const severeCount = domains.filter(d => severityDomains.includes(d.domain) && d.score >= 55).length;
  if (supplier.businessCritical && severeCount >= 2 && riskScore < 75) {
    escalated = `Composite score was ${riskScore} (would read ${levelFor(riskScore)}), but ${severeCount} of {Information security, Data privacy, Operational/BCP} scored high and this supplier is flagged business-critical/single-source, so the tier is raised to Critical.`;
    riskScore = Math.max(riskScore, 75);
  }

  let riskLevel = levelFor(riskScore);

  // ── Knock-out: a confirmed sanctions/debarment hit overrides every domain and every escalation. ──
  let knockOut: string | null = null;
  if (supplier.sanctionsConfirmed) {
    knockOut = "A confirmed sanctions or debarment match is recorded for this supplier. The tier is forced to Critical and the supplier must be moved to Blocked, independent of every other score.";
    riskScore = 100;
    riskLevel = "CRITICAL";
  }

  const dd = ddLevelFor(riskLevel);

  const verifiedRequired = requiredDocTypes.filter(t => byType.get(t)?.status === "VERIFIED").length;
  let complianceScore = requiredDocTypes.length > 0 ? Math.round((verifiedRequired / requiredDocTypes.length) * 100) : 100;
  complianceScore -= rejected.length * 10 + expired.length * 15;
  complianceScore = Math.max(0, Math.min(100, complianceScore));

  return {
    computedAt: new Date().toISOString(),
    riskScore, riskLevel, complianceScore,
    domains, unscored, ...(skipped.length > 0 && { notRelevant: skipped }),
    dueDiligenceLevel: dd.level,
    reassessmentMonths: dd.reassessmentMonths,
    knockOut, escalated,
  };
}

/** What we hold on a supplier that the rating rests on, besides their own record. */
export async function riskEvidence(supplierId: string) {
  const [last, problems, exceptions] = await Promise.all([
    prisma.riskAssessment.findFirst({ where: { supplierId, status: "DECIDED" }, orderBy: { decidedAt: "desc" } }),
    prisma.riskFinding.findMany({ where: { supplierId }, select: { domain: true, severity: true, description: true, status: true, questionId: true, assessmentId: true } }),
    prisma.riskException.findMany({ where: { supplierId, status: "APPROVED", domain: { not: null }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { domain: true } }),
  ]);
  return { review: last && reviewOf(last, problems), problems: problems.filter(p => p.status !== "CLOSED"), accepted: exceptions.map(e => e.domain!) };
}
/** A stored assessment as the scoring reads it. A gap whose problem was closed since counts as put right. */
export const reviewOf = (a: { id: string; profile: unknown; exposure: string; answers: unknown; checks: unknown }, problems: { status: string; questionId: string | null; assessmentId: string | null }[] = []): Review => ({
  profile: a.profile as Profile, exposure: a.exposure as Level, answers: a.answers as Answers, checks: a.checks as Checks,
  fixed: problems.flatMap(p => (p.assessmentId === a.id && p.questionId && p.status === "CLOSED" ? [p.questionId] : [])),
});

export async function recomputeAndSaveSupplierRisk(supplierId: string): Promise<RiskBreakdown | null> {
  const [supplier, profile, documents, evidence] = await Promise.all([
    prisma.supplier.findUnique({ where: { id: supplierId } }),
    prisma.supplierOnboardingProfile.findUnique({ where: { supplierId } }),
    prisma.supplierDocument.findMany({ where: { supplierId } }),
    riskEvidence(supplierId),
  ]);
  if (!supplier) return null;
  const breakdown = computeSupplierRisk(supplier, profile, documents, evidence);
  // One line of history each time it moves.
  if (supplier.riskScore !== breakdown.riskScore || supplier.riskLevel !== breakdown.riskLevel)
    await prisma.riskSnapshot.create({ data: { organizationId: supplier.organizationId, supplierId, score: breakdown.riskScore, level: breakdown.riskLevel, exposure: supplier.exposure, checked: breakdown.domains.length } });
  const nextReassessmentDue = new Date(Date.now() + breakdown.reassessmentMonths * 30 * 86_400_000);
  await prisma.supplier.update({
    where: { id: supplierId },
    data: {
      riskScore: breakdown.riskScore,
      riskLevel: breakdown.riskLevel,
      complianceScore: breakdown.complianceScore,
      lastRiskReview: new Date(),
      riskBreakdown: breakdown as object,
      dueDiligenceLevel: breakdown.dueDiligenceLevel,
      nextReassessmentDue,
      // A confirmed knock-out blocks the supplier outright — this is the one place a score is
      // allowed to change a status, and only because the "score" here is really a recorded fact,
      // not an inference.
      ...(breakdown.knockOut && supplier.status !== "BLOCKED" && { status: "BLOCKED" as const }),
    },
  });
  if (breakdown.knockOut && supplier.status !== "BLOCKED") tellErp(supplierId);
  return breakdown;
}
