import { test } from "node:test";
import assert from "node:assert/strict";
import { fromApi } from "@/lib/supplier-api";
import { supplierHeadline, supplierJourney } from "@/lib/supplier-journey";
import { bankAccount, bankProblem, moveProblem, supplierRights } from "@/lib/supplier-rules";

const s = (status: string, x: object = {}) => ({ status, onboardingStage: null, sanctionsConfirmed: false, ...x });
const move = (from: object, to: "ACTIVE" | "PENDING_APPROVAL" | "BLOCKED" | "INACTIVE", reason = "", missing = 0) => moveProblem(from as never, to, { reason, missing });

test("approving needs finished onboarding and no sanctions match", () => {
  assert.equal(move(s("PENDING_APPROVAL"), "ACTIVE"), null);
  assert.match(move(s("PENDING_APPROVAL"), "ACTIVE", "", 1)!, /1 thing is/);
  assert.match(move(s("PENDING_APPROVAL", { sanctionsConfirmed: true }), "ACTIVE")!, /sanctions/);
  assert.match(move(s("ACTIVE"), "ACTIVE")!, /already approved/);
});
test("there's no side door back to approved", () => {
  assert.match(move(s("BLOCKED", { onboardingStage: "ACTIVE" }), "ACTIVE", "ok now")!, /review/);
  assert.match(move(s("BLOCKED"), "INACTIVE", "retire")!, /blocked/);
  assert.match(move(s("INACTIVE", { onboardingStage: "VALIDATION" }), "ACTIVE", "ok")!, /never approved/);
  assert.equal(move(s("INACTIVE", { onboardingStage: "ACTIVE" }), "ACTIVE"), null);
  assert.match(move(s("BLOCKED", { sanctionsConfirmed: true }), "PENDING_APPROVAL", "again")!, /sanctions/);
  assert.equal(move(s("BLOCKED"), "PENDING_APPROVAL", "again"), null);
});
test("stopping a supplier needs a reason", () => {
  for (const to of ["BLOCKED", "INACTIVE"] as const) { assert.match(move(s("ACTIVE"), to)!, /why/); assert.equal(move(s("ACTIVE"), to, "failed audit"), null); }
});
test("rights: requesters see only what they need, and help with what they asked for", () => {
  const r = (role: string, x: object = {}, edit = false) => supplierRights({ id: "u", role }, { requestedById: null, status: "PENDING_APPROVAL", ...x }, edit);
  assert.deepEqual(r("REQUESTOR"), { manage: false, edit: false, work: false, insight: false });
  assert.deepEqual(r("REQUESTOR", { requestedById: "u" }), { manage: false, edit: false, work: true, insight: true });
  assert.equal(r("REQUESTOR", { requestedById: "u", status: "ACTIVE" }).work, false);
  assert.deepEqual(r("APPROVER"), { manage: false, edit: false, work: false, insight: true });
  assert.deepEqual(r("REQUESTOR", {}, true), { manage: false, edit: true, work: true, insight: true });
  assert.equal(r("PROCUREMENT").manage, true);
});
test("headline and progress follow the same facts", () => {
  const now = new Date(2026, 5, 20), v = (x: object = {}) => ({ status: "PENDING_APPROVAL", createdAt: now, contactEmail: "a@b.c", portalInvitedAt: null, portalSubmittedAt: null, onboardingReminders: 0, approvedAt: null, requestedBy: null, sanctionsConfirmed: false, ...x });
  const st = { onboarding: true, missing: 3, toCheck: 0, manage: true };
  const j = (x: object, y = st) => supplierJourney(v(x), y, now).map(i => `${i.key}:${i.state}`).join(" ");
  assert.match(supplierHeadline(v({ contactEmail: null }), st), /Add a contact email/);
  assert.match(supplierHeadline(v({ portalInvitedAt: now }), st), /Waiting for them to send 3 things/);
  assert.match(supplierHeadline(v(), { ...st, missing: 0 }), /Ready for your decision/);
  assert.equal(j({}), "added:done invited:now information:next approved:next");
  assert.equal(j({ portalInvitedAt: now }), "added:done invited:done information:now approved:next");
  assert.equal(j({}, { ...st, missing: 0 }), "added:done invited:done information:done approved:now");
  assert.equal(j({}, { ...st, onboarding: false, missing: 0 }), "added:done approved:now");
  assert.equal(j({ status: "BLOCKED", approvedAt: now }), "added:done approved:done blocked:stopped");
});
test("the public API can't pass anything it doesn't offer", () => {
  assert.deepEqual(fromApi({ name: "A", contact_email: "x", status: "ACTIVE", bankName: "B", bank_name: "B" }), { name: "A", contactEmail: "x" });
});

test("whoever entered the bank details can't approve them", () => {
  const by = (bankChangedById: string | null) => ({ bankChangedById, bankChangedByName: bankChangedById && "Asha" });
  assert.match(bankProblem(by("asha"), "asha")!, /someone else/);
  assert.equal(bankProblem(by("asha"), "ravi"), null);
  assert.equal(bankProblem(by(null), "asha"), null); // the supplier entered them
  assert.match(bankProblem(by("asha"), undefined)!, /Asha entered.*in the app/); // another system isn't a second person
  assert.equal(bankProblem(by(null), undefined), null);
});
test("one account is shown, approved and sent on", () => {
  const none = { bankName: null, accountNumber: null, iban: null, ifscCode: null, routingNumber: null, bsb: null, swiftCode: null, beneficiaryName: null };
  const file = { bankName: "Old Bank", bankAccountNumber: "111", bankRoutingNumber: "R" };
  assert.equal(bankAccount(file, { ...none, accountNumber: "999", iban: "", bankName: "New", ifscCode: "I", beneficiaryName: "Acme" })?.number, "999");
  assert.deepEqual(bankAccount(file, { ...none, bankName: "New" }), { name: "Old Bank", number: "111", routing: "R", holder: null });
  assert.equal(bankAccount({ ...file, bankAccountNumber: null }, null), null);
});
test("the headline says a colleague has to decide", () => {
  const sup = { status: "PENDING_APPROVAL", createdAt: new Date(), contactEmail: null, portalInvitedAt: null, portalSubmittedAt: null, onboardingReminders: 0, approvedAt: null, requestedBy: null, sanctionsConfirmed: false };
  assert.match(supplierHeadline(sup, { onboarding: true, missing: 0, toCheck: 0, manage: true, ownBank: true }), /colleague/);
  assert.match(supplierHeadline(sup, { onboarding: true, missing: 2, toCheck: 0, manage: true, ownBank: true }), /contact email/);
});
