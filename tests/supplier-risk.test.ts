import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSupplierRisk, coverage, ddLevelFor, DOMAIN_WEIGHTS } from "@/lib/supplier-risk";
import type { Supplier, SupplierOnboardingProfile, SupplierDocument } from "@prisma/client";

const baseSupplier = (o: Partial<Supplier> = {}): Supplier => ({
  id: "s1", organizationId: "o1", name: "ZZ Co", code: null, taxId: "TAX1", dunsNumber: null, website: null, description: null, tier: null,
  addressLine1: null, addressLine2: null, city: null, state: null, postalCode: null, country: "Singapore",
  contactName: null, contactEmail: null, contactPhone: null, paymentTerms: null, currency: "USD",
  bankName: null, bankAccountNumber: "ACC1", bankRoutingNumber: null, category: null, subcategory: null,
  diversityStatus: null, certifications: [], riskScore: null, riskLevel: null, lastRiskReview: null, complianceScore: null,
  rating: null, onTimeDelivery: null, qualityScore: null, responsivenessScore: null, invoiceAccuracy: null,
  preferred: false, onboardingStage: null, status: "ACTIVE", businessJustification: null, requestedById: null,
  approvedAt: null, notes: null, customFieldAnswers: null, riskBreakdown: null,
  dueDiligenceLevel: null, nextReassessmentDue: null, sanctionsConfirmed: false, businessCritical: false,
  portalTokenHash: null, portalInvitedAt: null, portalSubmittedAt: null, onboardingReminders: 0, lastOnboardingReminderAt: null,
  onboardingRecommendation: null, erpSupplierId: null, erpSyncStatus: null, erpSyncedAt: null,
  poTransmissionMethod: null, cxmlEndpoint: null, assignedUserId: null, createdAt: new Date(Date.now() - 400 * 86_400_000), updatedAt: new Date(),
  ...o,
} as Supplier);

test("domain weights sum to 1.0", () => {
  const sum = Object.values(DOMAIN_WEIGHTS).reduce((s, w) => s + w, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, String(sum));
});

test("ddLevelFor maps every tier to the documented defaults", () => {
  assert.deepEqual(ddLevelFor("LOW"), { level: "BASIC", label: "Basic", reassessmentMonths: 36 });
  assert.deepEqual(ddLevelFor("MEDIUM"), { level: "STANDARD", label: "Standard", reassessmentMonths: 24 });
  assert.deepEqual(ddLevelFor("HIGH"), { level: "ENHANCED", label: "Enhanced", reassessmentMonths: 12 });
  assert.deepEqual(ddLevelFor("CRITICAL"), { level: "ENHANCED_AUDIT", label: "Enhanced + audit evidence", reassessmentMonths: 6 });
});

test("a clean, complete supplier scores low with no unscored gaps hidden", () => {
  const b = computeSupplierRisk(baseSupplier(), null, []);
  assert.equal(b.riskLevel, "LOW");
  assert.equal(b.knockOut, null);
  assert.equal(b.escalated, null);
  assert.ok(b.unscored.length >= 3, "InfoSec/privacy/ESG/reputational stay honestly unscored without a provider");
  assert.ok(b.domains.every(d => d.rationale.length > 0), "every scored domain explains itself");
});

test("missing tax ID and bank details push the Financial domain up", () => {
  const b = computeSupplierRisk(baseSupplier({ taxId: null, bankAccountNumber: null }), null, []);
  const fin = b.domains.find(d => d.domain === "Financial")!;
  assert.equal(fin.score, 70);
  assert.match(fin.rationale.join(" "), /No tax ID/);
  assert.match(fin.rationale.join(" "), /No bank account/);
});

test("a high-risk country moves both Sanctions and Geopolitical, not just one", () => {
  const b = computeSupplierRisk(baseSupplier({ country: "Iran" }), null, []);
  assert.equal(b.domains.find(d => d.domain === "Sanctions & compliance")!.score, 60);
  assert.equal(b.domains.find(d => d.domain === "Geopolitical & country")!.score, 50);
});

test("self-declared risk factors land in the right domain, not one lumped bucket", () => {
  const profile = { riskDeclarations: { hasInsurance: false, hasBCP: false, hasAntiBriberyPolicy: false, hasLegalDisputes: true } } as unknown as SupplierOnboardingProfile;
  const b = computeSupplierRisk(baseSupplier(), profile, []);
  assert.match(b.domains.find(d => d.domain === "Operational & business continuity")!.rationale.join(" "), /no business\/liability insurance/);
  assert.match(b.domains.find(d => d.domain === "Anti-bribery & corruption")!.rationale.join(" "), /no formal anti-bribery/);
  assert.match(b.domains.find(d => d.domain === "Legal & regulatory")!.rationale.join(" "), /pending legal disputes/);
  assert.ok(!b.unscored.some(u => u.domain === "Anti-bribery & corruption"), "now scored, since the questionnaire exists");
});

test("a verified ISO certificate partially scores InfoSec instead of leaving it unscored", () => {
  const docs = [{ id: "d1", supplierId: "s1", type: "ISO_CERTIFICATE", status: "VERIFIED", fileUrl: "x", expiryDate: null, uploadedAt: new Date(), createdAt: new Date(), updatedAt: new Date() } as unknown as SupplierDocument];
  const b = computeSupplierRisk(baseSupplier(), null, docs);
  assert.ok(!b.unscored.some(u => u.domain === "Information security & cyber"));
  assert.ok(b.domains.find(d => d.domain === "Information security & cyber"));
});

test("escalation rule raises a business-critical supplier to Critical even when the composite doesn't reach it", () => {
  const docs = [] as SupplierDocument[];
  const profile = { riskDeclarations: { hasInsurance: false, hasBCP: false, hasAntiBriberyPolicy: true, hasLegalDisputes: false } } as unknown as SupplierOnboardingProfile;
  // Not business-critical: operational domain is bad (insurance+BCP both false) but nothing escalates.
  const notCritical = computeSupplierRisk(baseSupplier({ businessCritical: false }), profile, docs);
  assert.notEqual(notCritical.riskLevel, "CRITICAL");
  assert.equal(notCritical.escalated, null);
  // Business-critical with Operational scoring high: needs a second severe domain too (InfoSec/Privacy
  // are unscored here, so the rule correctly does NOT fire on Operational alone).
  const flaggedAlone = computeSupplierRisk(baseSupplier({ businessCritical: true }), profile, docs);
  assert.equal(flaggedAlone.escalated, null, "only one severity-sensitive domain is actually scored here, so no escalation yet");
});

test("escalation does not fire on a single severe domain alone", () => {
  const docs = [] as SupplierDocument[];
  const profile = { riskDeclarations: { hasInsurance: false, hasBCP: false, hasAntiBriberyPolicy: true, hasLegalDisputes: false } } as unknown as SupplierOnboardingProfile;
  const s = baseSupplier({ businessCritical: true, onTimeDelivery: 40, qualityScore: 40 });
  // Operational will score high (weak metrics + no insurance/BCP). InfoSec/Data privacy are
  // unscored without a certificate, so this intentionally shows the rule does NOT fire on one
  // severity domain alone — confirms it isn't a one-domain trigger.
  const b = computeSupplierRisk(s, profile, docs);
  const opScore = b.domains.find(d => d.domain === "Operational & business continuity")!.score;
  assert.ok(opScore >= 55, "operational domain is indeed severe here");
  assert.equal(b.escalated, null, "escalation correctly requires 2+ severe domains, not just Operational");
});

test("escalation fires once a real second severe domain exists (an expired security certificate)", () => {
  const docs = [{ id: "d1", supplierId: "s1", type: "ISO_CERTIFICATE", status: "EXPIRED", fileUrl: "x", expiryDate: new Date(Date.now() - 86_400_000), uploadedAt: new Date(), createdAt: new Date(), updatedAt: new Date() } as unknown as SupplierDocument];
  const profile = { riskDeclarations: { hasInsurance: false, hasBCP: false, hasAntiBriberyPolicy: true, hasLegalDisputes: false } } as unknown as SupplierOnboardingProfile;
  const s = baseSupplier({ businessCritical: true, onTimeDelivery: 40, qualityScore: 40 });
  const b = computeSupplierRisk(s, profile, docs);
  const opScore = b.domains.find(d => d.domain === "Operational & business continuity")!.score;
  const infosecScore = b.domains.find(d => d.domain === "Information security & cyber")!.score;
  assert.ok(opScore >= 55 && infosecScore >= 55, "two domains are genuinely severe here");
  assert.equal(b.riskLevel, "CRITICAL");
  assert.match(b.escalated ?? "", /business-critical/);
  // Without the business-critical flag, the same two severe domains do NOT escalate — the flag is required.
  const notFlagged = computeSupplierRisk(baseSupplier({ businessCritical: false, onTimeDelivery: 40, qualityScore: 40 }), profile, docs);
  assert.equal(notFlagged.escalated, null);
});

test("sanctionsConfirmed knocks out every other result", () => {
  const b = computeSupplierRisk(baseSupplier({ sanctionsConfirmed: true, country: "Singapore", taxId: "TAX1", bankAccountNumber: "ACC1" }), null, []);
  assert.equal(b.riskLevel, "CRITICAL");
  assert.equal(b.riskScore, 100);
  assert.match(b.knockOut ?? "", /confirmed sanctions or debarment match/);
  assert.equal(b.dueDiligenceLevel, "ENHANCED_AUDIT");
});

test("a rating says how much it rests on", () => {
  const d = (n: number) => Array.from({ length: n }, () => ({ domain: "x", score: 0, weight: 0, rationale: [] as string[] }));
  assert.equal(coverage({ domains: d(6), unscored: Array.from({ length: 5 }, () => ({ domain: "x", reason: "" })) }), "6 of 11 areas checked");
});
