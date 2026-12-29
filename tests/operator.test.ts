import { test } from "node:test";
import assert from "node:assert/strict";
import { isOperatorSecret, isOperatorSession, operatorPageReady, operatorSession } from "../lib/operator";
import { extendedTrial, licenceEnd, licenceStatus } from "../lib/licence-status";
import { limitFor } from "../lib/rate-limit";

test("the workspace controls open only with the right code, for a limited time", () => {
  const before = process.env.PLATFORM_ADMIN_SECRET;
  try {
    delete process.env.PLATFORM_ADMIN_SECRET;
    assert.equal(isOperatorSecret(""), false); assert.equal(operatorPageReady(), false); assert.equal(isOperatorSession(operatorSession()), false);
    process.env.PLATFORM_ADMIN_SECRET = "short";
    assert.equal(operatorPageReady(), false); assert.equal(isOperatorSession(operatorSession()), false);
    process.env.PLATFORM_ADMIN_SECRET = "a".repeat(32);
    assert.equal(isOperatorSecret("a".repeat(32)), true); assert.equal(isOperatorSecret("a".repeat(31)), false);
    const now = Date.now(), t = operatorSession(now);
    assert.equal(isOperatorSession(t, now + 1000), true);
    assert.equal(isOperatorSession(t, now + 9 * 3_600_000), false);
    assert.equal(isOperatorSession(t.replace(/^\d+/, String(now + 1e12)), now), false);
    for (const bad of [undefined, "", ".", "x.y", `${now + 1000}.`]) assert.equal(isOperatorSession(bad, now), false);
    process.env.PLATFORM_ADMIN_SECRET = "b".repeat(32);
    assert.equal(isOperatorSession(t, now), false);
  } finally { if (before === undefined) delete process.env.PLATFORM_ADMIN_SECRET; else process.env.PLATFORM_ADMIN_SECRET = before; }
  assert.equal(limitFor("/api/platform/session", "POST")?.limit, 5);
});

test("licence standing, extensions and end dates", () => {
  const now = new Date("2026-12-29T10:00:00Z"), at = (d: string) => new Date(d);
  assert.equal(licenceStatus({ plan: "TRIAL", licenseExpiresAt: at("2027-01-02T10:00:00Z") }, now).label, "Trial, 4 days left");
  assert.equal(licenceStatus({ plan: "TRIAL", licenseExpiresAt: at("2026-12-01") }, now).label, "Trial ended");
  assert.equal(licenceStatus({ plan: "FULL_SUITE", licenseExpiresAt: at("2026-12-01") }, now).label, "Expired");
  assert.equal(licenceStatus({ plan: "FULL_SUITE", licenseExpiresAt: null }, now).label, "Active");
  assert.equal(extendedTrial(at("2027-01-02T10:00:00Z"), now).toISOString(), "2027-01-16T10:00:00.000Z");
  assert.equal(extendedTrial(at("2026-12-01T10:00:00Z"), now).toISOString(), "2027-01-12T10:00:00.000Z");
  assert.equal(licenceEnd("2027-02-28").toISOString(), "2027-02-28T23:59:59.999Z");
});
