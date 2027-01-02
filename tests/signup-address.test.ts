import { test } from "node:test";
import assert from "node:assert/strict";
import { companyDomain, homeDomain, nameFromDomain } from "../lib/company-email";
import { isAppPage, MENU } from "../lib/nav";
import { isReservedSlug, isValidSlug } from "../lib/tenant";
import { areaOfPage, recordOfPage } from "../lib/assistant/areas";
import nextConfig from "../next.config";

test("only a company's own email address can open a workspace", () => {
  for (const e of ["a@gmail.com", "A@GMAIL.COM", "a@hotmail.com", "a@hotmail.co.uk", "a@yahoo.co.in", "a@yahoo.fr", "a@outlook.com", "a@live.com", "a@icloud.com", "a@proton.me", "a@rediffmail.com", "a@gmx.de", "a@me.com"]) { const r = companyDomain(e); assert.ok(r.ok === false && /personal mailbox/.test(r.error), e); }
  for (const e of ["a@mailinator.com", "a@x.yopmail.com"]) { const r = companyDomain(e); assert.ok(r.ok === false && /temporary/.test(r.error), e); }
  for (const e of ["a@", "a", "a@acme", "a@-acme.com", "a@acme..com"]) assert.equal(companyDomain(e).ok, false, e);
  for (const [e, d] of [["Jane@Acme.com", "acme.com"], ["j@eu.acme.co.uk", "eu.acme.co.uk"], ["j@live.acme.com", "live.acme.com"], ["j@outlookadvisers.com", "outlookadvisers.com"], ["j@veltriance.com", "veltriance.com"]]) assert.deepEqual(companyDomain(e), { ok: true, domain: d });
});

test("an older workspace belongs to the company most of its people are from", () => {
  assert.equal(homeDomain(["a@Acme.com"]), "acme.com");
  assert.equal(homeDomain(["guest@adviser.com", "a@acme.com", "b@acme.com"]), "acme.com"); // a guest was first
  assert.equal(homeDomain(["a@acme.com", "guest@adviser.com"]), "acme.com"); // a tie goes to the earliest
  assert.equal(homeDomain(["x@gmail.com", "y@gmail.com", "a@acme.com"]), "acme.com"); // personal mailboxes don't count
  assert.equal(homeDomain(["x@gmail.com"]), null);
  assert.equal(homeDomain([]), null);
});

test("a workspace is named after its company's domain", () => {
  for (const [d, n] of [["acme.com", "acme"], ["acme.co.uk", "acme"], ["mail.acme.co.in", "acme"], ["eu.acme.com", "acme"], ["big-co.io", "big-co"], ["com.com", "com"]]) assert.equal(nameFromDomain(d), n, d);
  assert.equal(isValidSlug("3m"), false); // gets "-co" added instead
  assert.equal(isReservedSlug("home"), true);
});

test("pages of the app are told apart from the ones people open without signing in", () => {
  for (const p of ["/home", "/suppliers", "/suppliers/abc", "/settings", "/intake/form", "/purchase-orders/1", "/risk"]) assert.equal(isAppPage(p), true, p);
  for (const p of ["/", "/login", "/supplier", "/supplier/tok", "/onboard/x", "/onboarding", "/sign/x", "/approve/x", "/create-organization", "/platform"]) assert.equal(isAppPage(p), false, p);
  for (const p of MENU.flatMap(a => a.pages)) assert.ok(!p.href.includes("dashboard") && areaOfPage(p.href.split("?")[0]), p.href);
  assert.deepEqual(recordOfPage("/suppliers/0e37df36-f698-11e6-8dd4-cb9ced3df976"), { kind: "supplier", id: "0e37df36-f698-11e6-8dd4-cb9ced3df976" });
});

test("old addresses lead to the new ones, the more exact first", async () => {
  const r = await nextConfig.redirects!() as { source: string; destination: string }[], at = (s: string) => r.findIndex(x => x.source === s);
  assert.equal(r[at("/dashboard")].destination, "/home");
  assert.ok(at("/dashboard") < at("/dashboard/:path*") && at("/dashboard/admin/:path*") < at("/dashboard/:path*"));
});
