import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { access, AREA_KEYS, AREAS, areaOfPage, openAreas, recordOfPage, refusal, starters, type AreaKey, type Who } from "@/lib/assistant/areas";
import { narrow, sums } from "@/lib/assistant/context";
import { asAnswer, guideFor, GUIDES, guideQuestions } from "@/lib/assistant/guide";
import { asksInstead, refIn, understand } from "@/lib/assistant/understand";
import { ALL_MODULES } from "@/lib/license-catalog";
import { menuFor } from "@/lib/nav";

const ROLES = ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], who = (role: string, modules: readonly string[] = ALL_MODULES): Who => ({ role, modules }), ADMIN = who("ADMIN");
const read = (q: string) => { const a = understand(q); return [a.act, a.area, a.view ?? null].join(" "); };

test("questions about every part of the platform are understood", () => {
  const want: Record<string, string> = {
    "I need 10 laptops": "buy intake ", "please order 20 chairs": "buy intake ", "raise a request for 5 monitors": "buy intake ", "buy a risk assessment": "buy intake ", "reorder paper": "buy intake ", "I want to raise a request": "how requests ",
    "Where are my requests?": "show requests ", "rejected requests": "show requests closed", "my drafts": "show requests draft", "requests waiting for approval": "show requests approval",
    "What's waiting for me?": "show approvals ", "is there anything for me to approve": "show approvals ", "how do I change my approval cover": "how approvals ",
    "what's in the catalogs": "show catalogs ", "how much is a laptop": "show catalogs ", "what is a punchout catalog": "explain catalogs ",
    "Which orders are late?": "show orders late", "what orders haven't been delivered": "show orders waiting", "what still has to be sent": "show orders send", "who do we buy laptops from": "show orders ", "the goods arrived damaged, what do I do": "how orders ",
    "which invoices are on hold": "show invoices fix", "what do we owe": "show invoices pay", "overdue invoices": "show invoices late", "how do I pay an invoice": "how invoices ",
    "Which suppliers aren't approved yet?": "show suppliers onboarding", "preferred suppliers": "show suppliers preferred", "Add a new supplier": "how suppliers ", "which documents are expiring": "show onboarding ", "how do I send the onboarding link": "how onboarding ", "why is Nova high risk": "show risk risk", "which assessments need me": "show tprm ", "how do I assess a supplier": "how tprm ", "what is exposure": "explain tprm ", "third party risk": "show tprm ",
    "what's out for quotes": "show sourcing open", "compare the bids": "show sourcing decide", "extend the deadline": "how sourcing ", "which contracts end soon": "show contracts ending", "what's out for signature": "show contracts sign", "what is sourcing": "explain sourcing ",
    "what are the agents waiting for": "show agents ", "what policies do we have": "show policies ", "how much budget is left": "show budgets ", "what happens if I go over budget": "how budgets ",
    "Who approves what I buy?": "show rules ", "who approves purchases over 50000": "show rules ", "do I need approval for a small purchase": "show rules ", "who has access": "show people ", "what can an approver do": "how people ", "turn off someone's access": "how people ", "how do I add a question to the form": "how questions ", "which categories do we have": "show lists ", "delivery addresses": "show lists ", "what is account code 5200": "show codes ", "how many seats are left": "show plan ", "is SAP connected": "show connections ", "who changed the approval rules": "show activity ", "what changed today": "show activity ", "which systems have access": "show developer ",
    "how much have we spent this month": "show spending ", "top suppliers": "show spending ", "what needs me today": "show today ", hello: "hello  ", "thanks!": "thanks  ", "what can you do": "help  ",
  };
  for (const [q, w] of Object.entries(want)) assert.equal(read(q), w, q);
});
test("names are kept, and the words of the question aren't", () => {
  const want: Record<string, string[]> = { "has my laptop order arrived?": ["laptop"], "show me all POs for Steelworks": ["steelworks"], "unpaid invoices from Nova": ["nova"], "is marketing over budget": ["marketing"], "which requests have been stuck the longest": [], "who are the admins": [], "what does Nova still need to send?": ["nova"] };
  for (const [q, w] of Object.entries(want)) assert.deepEqual(understand(q).words, w, q);
  assert.equal(understand("show me all POs for Steelworks").mine, false); assert.equal(understand("where are my orders").mine, true);
  // An order that hasn't arrived must still be found by someone asking whether it has.
  assert.equal(understand("has my laptop order arrived?").view, undefined);
});
test("a record is recognised however its number is typed", () => {
  assert.deepEqual(refIn("where is req-2026-12"), { kind: "request", number: "REQ-2026-00012" }); assert.deepEqual(refIn("po 2026 5"), { kind: "order", number: "PO-2026-00005" }); assert.deepEqual(refIn("SUP-00004 status"), { kind: "supplier", number: "SUP-00004" }); assert.equal(refIn("a budget of 2026"), undefined);
});
test("\"it\" is what they're looking at, or what was just talked about", () => {
  const page = { kind: "supplier" as const, id: "s1" }, last = { area: "requests" as const, record: { kind: "request" as const, id: "r1" } };
  assert.deepEqual(understand("What do they still need to send?", { page }).record, page); assert.deepEqual(understand("who still has to approve it?", { last }).record, last.record); assert.deepEqual(understand("what happens next?", { last }).record, last.record);
  const from = understand("What have we ordered from them?", { page }); assert.deepEqual([from.area, from.record], ["orders", page]);
  assert.equal(understand("where are my requests?", { page }).record, undefined); assert.equal(understand("and the late ones?", { last: { area: "orders" } }).view, "late");
  // This page wins over the last thing said when they say "this".
  assert.deepEqual(understand("where is this now?", { page, last }).record, page);
});

test("every page in the menu can be asked about by exactly those who can open it", () => {
  for (const role of ROLES) for (const modules of [ALL_MODULES, ["INTAKE_TO_PO"], ["SUPPLIER_RISK"], ["CONTRACTS", "SOURCING"], []]) {
    const w = who(role, modules), links = JSON.stringify(menuFor(role as never, modules as never)).match(/\/dashboard[^"]*/g) ?? [];
    for (const href of links) { const [path, query] = href.split("?"), k = areaOfPage(path, new URLSearchParams(query).get("tab")); assert.ok(k, `${href} has no subject`); if (path !== "/dashboard") assert.equal(access(k!, w), "yes", `${role} can open ${href} with ${modules}, so can ask about it`); }
  }
});
test("nobody is told about what they can't open", () => {
  const closed = (role: string) => AREA_KEYS.filter(k => access(k, who(role)) === "role");
  for (const k of ["invoices", "sourcing", "contracts", "budgets", "policies", "agents", "people", "rules", "codes", "activity", "developer", "plan", "connections"] as AreaKey[]) assert.ok(closed("REQUESTOR").includes(k), k);
  assert.ok(!closed("APPROVER").includes("contracts")); assert.ok(closed("PROCUREMENT").includes("people")); assert.deepEqual(closed("ADMIN"), []);
  assert.match(refusal("people", who("REQUESTOR"), ["Asha", "Ravi"]), /ask them: Asha or Ravi\.$/); assert.match(refusal("invoices", who("ADMIN", ["INTAKE_TO_PO"])), /^Invoices aren't part of your workspace's plan/);
  for (const role of ROLES) for (const k of AREA_KEYS) if (access(k, who(role)) !== "yes") assert.ok(guideQuestions(k, who(role)).every(() => k === "rules"), `${role} ${k}`);
  assert.deepEqual(openAreas(who("ADMIN", [])).filter(k => AREAS[k].module), []);
});
test("whatever is suggested has an answer", () => {
  // Every question offered anywhere in the assistant that starts like a how-to has to lead to one of the guides.
  const known = (q: string) => ROLES.some(r => guideFor(understand(q).area, q, who(r))), src = ["areas", "lists", "records", "settings", "index"].map(f => readFileSync(`lib/assistant/${f}.ts`, "utf8")).join("\n");
  const offered = [...src.matchAll(/"((?:How do I|How does|How is|What happens when|What happens if|What happens after|Can I|Can one)[^"]*\?)"/g)].map(m => m[1]);
  assert.ok(offered.length > 30); for (const q of offered) if (!/^What happens next/.test(q)) assert.ok(known(q), `no guide for "${q}"`);
  for (const g of GUIDES) { const w = ROLES.flatMap(r => [who(r), who(r, ALL_MODULES.filter(m => m !== "TPRM"))]).find(x => guideQuestions(g.area, x).includes(g.q)); assert.ok(w, g.q); assert.equal(guideFor(g.area, g.q, w!)?.q, g.q); assert.ok(asAnswer(g, w!).text); const a = understand(g.q); assert.ok(a.area && a.sure, `"${g.q}" isn't understood`); }
  for (const role of ROLES) for (const path of ["/dashboard", "/dashboard/requisitions", "/dashboard/suppliers", "/dashboard/admin"]) for (const q of starters(path, null, who(role))) { const a = understand(q); assert.ok(a.act === "help" || a.area, q); }
});
test("a how-to is only given when it fits", () => {
  assert.equal(guideFor("orders", "how do I export orders", ADMIN), null); assert.equal(guideFor("requests", "can suppliers see my request", ADMIN), null);
  assert.equal(guideFor("onboarding", "how do I send the onboarding link", ADMIN)?.q, "How do I send or resend the onboarding link?"); assert.equal(guideFor("suppliers", "how do I add a supplier", who("REQUESTOR"))?.q, "How do I ask for a new supplier?");
});
test("pages and records are recognised from the address", () => {
  const id = "0b7c1f0e-1111-4222-8333-444455556666";
  assert.deepEqual(recordOfPage(`/dashboard/purchase-orders/${id}`), { kind: "order", id }); assert.equal(recordOfPage("/dashboard/suppliers/new"), null); assert.equal(areaOfPage("/dashboard/admin", "codes"), "codes"); assert.equal(areaOfPage("/dashboard/admin"), "plan");
});
test("while a request is being written, a question is answered and a detail isn't", () => {
  for (const q of ["where are my requests?", "how do I add a supplier?", "who approves what I buy?", "what's in the catalogs?"]) assert.ok(asksInstead(q, true), q);
  for (const q of ["10 laptops at 60000 each", "make it 12", "can you make it 12?", "what about delivery to Mumbai?", "change the supplier to Nova", "by next Friday", "from our supplier Nova", "I need approval by Friday", "when will it be delivered?", "add a contract for cleaning", "is it possible to have it delivered in two lots?"]) assert.ok(!asksInstead(q, true), q);
  for (const q of ["Office cleaning for six months from Sparkle Facilities", "a quote for 20 chairs", "I need a new supplier for paper"]) assert.ok(!asksInstead(q, false), q);
});
test("words are looked for together first, then apart", async () => {
  const tried: string[] = [], f = await narrow(["blue", "chairs"], ["name", "supplier.name"], async x => { tried.push(JSON.stringify(x)); return tried.length > 1 ? 1 : 0; });
  assert.ok(tried[0].startsWith('{"AND"') && JSON.stringify(f).startsWith('{"OR"') && tried[0].includes('"supplier":{"name":{"contains":"chair"')); assert.equal(await narrow(["x"], ["name"], async () => 0), null); assert.equal(await narrow([], ["name"], async () => 1), null);
});
test("amounts in different currencies are never added together", () => { assert.match(sums([{ currency: "INR", amount: 10 }, { currency: "USD", amount: 5 }, { currency: "INR", amount: 5 }]), /15.* and .*5/); });
