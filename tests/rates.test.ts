import assert from "node:assert/strict";
import { test } from "node:test";
import { countOf, numberFor } from "../lib/numbering";
import { convert, inOne, ratesNote, readRates, roughly, type Rates } from "../lib/rates";

const r: Rates = { asOf: new Date("2027-01-01T00:00:00Z"), perUsd: { USD: 1, INR: 80, EUR: 0.5 } };
test("amounts are converted through the dollar, and never guessed", () => {
  assert.equal(convert(8000, "INR", "USD", r), 100); assert.equal(convert(8000, "INR", "EUR", r), 50); assert.equal(convert(7, "XYZ", "XYZ", r), 7); assert.equal(convert(7, "XYZ", "USD", r), null);
  assert.equal(inOne([{ currency: "INR", amount: 80 }, { currency: "USD", amount: 1 }, { currency: "XYZ", amount: 9 }], "USD", r), 2); assert.equal(inOne([{ currency: "XYZ", amount: 9 }], "USD", r), null);
  assert.equal(roughly(1234.56), 1235); assert.equal(roughly(1.239), 1.24); assert.equal(ratesNote("USD", r), "Other currencies are converted to USD at the rates of 1 Jan 2027.");
});
test("an answer that isn't a list of rates is ignored", () => {
  assert.equal(readRates({ error: "busy" }), null); assert.equal(readRates([]), null); assert.equal(readRates([{ quote: "INR", rate: 80, date: "2027-01-01" }]), null, "one rate isn't a list");
  const many = ["EUR", "GBP", "INR", "AUD", "CAD", "SGD", "AED", "JPY", "CHF", "ZAR", "SAR"].map((quote, i) => ({ quote, rate: i + 1, date: "2027-01-01" })), got = readRates([...many, { quote: "BAD", rate: -1, date: "2027-01-01" }, { quote: "x", rate: 2 }])!;
  assert.equal(got.perUsd.INR, 3); assert.equal(got.perUsd.USD, 1); assert.ok(!("BAD" in got.perUsd)); assert.equal(got.asOf.toISOString().slice(0, 10), "2027-01-01");
});
test("numbers are a short name and six digits, without a year", () => {
  assert.equal(numberFor("REQUEST", 100012), "PR-100012"); assert.equal(numberFor("ORDER", 100001), "PO-100001"); assert.equal(numberFor("SUPPLIER", 100104), "V-100104");
  assert.equal(countOf("ORDER", "PO-100012"), 100012); assert.equal(countOf("ORDER", "PO-2027-00012"), null, "older ones aren't counted"); assert.equal(countOf("REQUEST", null), null);
});
