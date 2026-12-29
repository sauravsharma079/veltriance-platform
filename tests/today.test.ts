import { test } from "node:test";
import assert from "node:assert/strict";
import { mainCurrency, spendSummary } from "@/lib/today";

const o = (y: number, m: number, d: number, totalAmount: number, category: string | null = "IT") => ({ createdAt: new Date(y, m - 1, d, 9), totalAmount, category });

test("spend: quarter counts only this quarter", () => {
  const s = spendSummary([o(2026, 11, 5, 100), o(2026, 9, 30, 999), o(2026, 12, 2, 50, null)], new Date(2026, 11, 29, 12));
  assert.equal(s.quarterTotal, 150);
  assert.deepEqual(s.quarter.map(c => c.name), ["IT", "No category"]);
});
test("spend: month change compares the same days, and is null with nothing to compare", () => {
  const now = new Date(2026, 11, 10, 12);
  assert.equal(spendSummary([o(2026, 11, 5, 100), o(2026, 11, 25, 900), o(2026, 12, 3, 150)], now).change, 50);
  assert.equal(spendSummary([o(2026, 12, 3, 150)], now).change, null);
  // 31 March must not reach past the end of February
  assert.equal(spendSummary([o(2026, 2, 28, 100), o(2026, 3, 2, 100)], new Date(2026, 2, 31, 12)).change, 0);
});
test("spend: six months in order across a year end; long category lists fold", () => {
  const s = spendSummary(Array.from({ length: 9 }, (_, i) => o(2027, 1, 5, 10 + i, `C${i}`)), new Date(2027, 0, 20));
  assert.deepEqual(s.months.map(m => m.label), ["Aug", "Sept", "Oct", "Nov", "Dec", "Jan"]);
  assert.equal(s.quarter.length, 6);
  assert.equal(s.quarter[5].name, "4 others");
  assert.equal(s.quarter.reduce((a, c) => a + c.value, 0), s.quarterTotal);
});
test("main currency is the most used one", () => {
  assert.equal(mainCurrency(["USD", "INR", "INR"]), "INR");
  assert.equal(mainCurrency([]), "INR");
});
