import test from "node:test";
import assert from "node:assert/strict";
import { chaseFor, mayChase } from "@/lib/agents/definitions/order-follow-up";
import { routeFor } from "@/lib/agents/definitions/invoice-resolver";
import { priceFact } from "@/lib/request-brief";
import { subjectOf } from "@/lib/agents/runtime";
import { digestWindow } from "@/lib/agents/digest";
import { describeAction } from "@/lib/agents/describe";
import { AGENTS } from "@/lib/agents/registry";
import { FLOW } from "@/lib/agents/flow";

const now = new Date("2026-12-30T12:00:00Z"), ago = (d: number) => new Date(now.getTime() - d * 86_400_000);
const order = { status: "SENT", routingMethod: "EMAIL", issuedAt: ago(4), expectedDelivery: null };

test("orders are chased only when they need it", () => {
  assert.equal(chaseFor(order, now), "confirm");
  assert.equal(chaseFor({ ...order, issuedAt: ago(1) }, now), null);
  assert.equal(chaseFor({ ...order, status: "ACKNOWLEDGED" }, now), null);
  assert.equal(chaseFor({ ...order, status: "ACKNOWLEDGED", expectedDelivery: ago(3) }, now), "late");
  assert.equal(chaseFor({ ...order, status: "RECEIVED", expectedDelivery: ago(3) }, now), null);
  assert.equal(chaseFor({ ...order, routingMethod: "MANUAL" }, now), null);
  assert.equal(chaseFor({ ...order, issuedAt: ago(90) }, now), null);
});
test("a supplier isn't chased too often", () => {
  assert.equal(mayChase([], "confirm", now), true);
  assert.equal(mayChase([{ kind: "confirm", at: ago(2) }], "confirm", now), false);
  assert.equal(mayChase([{ kind: "confirm", at: ago(2) }], "late", now), false);
  assert.equal(mayChase([{ kind: "confirm", at: ago(6) }], "confirm", now), true);
  assert.equal(mayChase([{ kind: "confirm", at: ago(12) }, { kind: "confirm", at: ago(6) }], "confirm", now), false);
});
test("a held invoice goes to whoever can fix it", () => {
  const i = (...codes: string[]) => codes.map(code => ({ code, blocking: true })) as Parameters<typeof routeFor>[0];
  assert.equal(routeFor(i("NOT_RECEIVED"), "SUPPLIER"), "goods");
  assert.equal(routeFor(i("PRICE_HIGHER", "NOT_RECEIVED"), "SUPPLIER"), "return");
  assert.equal(routeFor(i("PRICE_HIGHER"), "MANUAL"), "check_entry");
  assert.equal(routeFor(i("PRICE_HIGHER", "SOMETHING_ELSE"), "SUPPLIER"), "person");
  assert.equal(routeFor([], "SUPPLIER"), "person");
});
test("a price is mentioned only when it moved by a tenth", () => {
  const last = { unitPrice: 100, poNumber: "PO-1", at: ago(30) };
  assert.equal(priceFact({ description: "Chair", unitPrice: 105 }, last, "INR"), null);
  assert.match(priceFact({ description: "Chair", unitPrice: 110 }, last, "INR")!.text, /10% more/);
  assert.equal(priceFact({ description: "Chair", unitPrice: 80 }, last, "INR")!.warn, false);
  assert.equal(priceFact({ description: "Chair", unitPrice: 80 }, null, "INR"), null);
});
test("the same subject reads the same in any order", () => assert.equal(subjectOf({ a: 1, b: 2 }), subjectOf({ b: 2, a: 1 })));
test("daily emails cover each moment exactly once", () => {
  const a = digestWindow(new Date("2026-12-30T03:01:00Z")), b = digestWindow(new Date("2026-12-31T03:58:00Z"));
  assert.equal(a.lt.toISOString(), "2026-12-30T03:00:00.000Z");
  assert.equal(b.gte.getTime(), a.lt.getTime());
});
test("every agent has a place, and every action has plain words", () => {
  for (const a of AGENTS) {
    assert.ok(FLOW.some(f => f.key === a.stage), a.key);
    for (const t of a.tools.filter(x => x.risk === "write")) assert.notEqual(describeAction({ tool: t.name, input: { subject: "s" } }).title, t.name.replace(/_/g, " "), t.name);
  }
});
