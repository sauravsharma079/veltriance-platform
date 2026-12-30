import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, toCsv } from "@/lib/csv";
import { checkRows, readHeadings } from "@/lib/supplier-upload";

test("reads what Excel really saves", () => {
  const a = parseCsv('\uFEFFname,city,notes\r\n"Acme, ""The Best"" Ltd",Pune,"two\nlines"\r\n\r\nNova,,\r\n');
  assert.deepEqual(a.headers, ["name", "city", "notes"]);
  assert.deepEqual(a.rows.map(r => r.cells), [{ name: 'Acme, "The Best" Ltd', city: "Pune", notes: "two\nlines" }, { name: "Nova", city: "", notes: "" }]);
  assert.equal(parseCsv("Name;Stadt\nMüller GmbH;Köln").rows[0].cells.Name, "Müller GmbH");
  assert.equal(parseCsv("name\tcity\nNova\tPune").rows[0].cells.city, "Pune");
  assert.equal(parseCsv("name").rows.length, 0); assert.equal(parseCsv("").rows.length, 0);
  assert.deepEqual(parseCsv(toCsv([["name", "city"], ['A "b", c', "x\ny"]])).rows[0].cells, { name: 'A "b", c', city: "x\ny" });
});
const file = [{ name: "Acme Pvt. Ltd.", code: "SUP-101", taxId: "AAACT 2727Q", contactEmail: "Orders@acme.example" }];
const check = (...rows: Record<string, string>[]) => checkRows(rows.map((cells, i) => ({ line: i + 2, cells })), file, ["asha@us.example"]);
test("duplicates are found on file and inside the list", () => {
  const r = check({ name: "ACME Limited" }, { name: "Other", "Tax ID": "aaact2727q" }, { name: "Third", email: "orders@ACME.example" }, { name: "Fourth", code: "sup-101" }, { name: "Nova Systems Ltd", email: "a@nova.example" }, { name: "Nova Systems" }, { name: "Fresh", email: "a@nova.example" });
  assert.deepEqual(r.map(x => x.result), ["duplicate", "duplicate", "duplicate", "duplicate", "new", "duplicate", "duplicate"]);
  assert.match(r[0].why!, /Same name as Acme Pvt\. Ltd\. \(SUP-101\)/); assert.match(r[5].why!, /Nova Systems Ltd in row 6/);
});
test("mistakes are explained, and nothing is guessed", () => {
  const r = check({ name: "" , city: "Pune" }, { name: "A", contactEmail: "nope@" }, { name: "B", contactEmail: "Asha@us.example" }, { name: "C", currency: "rupees" }, { "Supplier Name": "D", Country: "uk" }, { name: "E", country: "Kenya" });
  assert.deepEqual(r.map(x => x.result), ["mistake", "mistake", "mistake", "mistake", "new", "new"]);
  assert.match(r[0].why!, /no name/); assert.match(r[1].why!, /isn't valid/); assert.match(r[2].why!, /own workspace/); assert.match(r[3].why!, /three-letter/);
  assert.equal(r[4].row!.country, "United Kingdom"); assert.equal(r[5].row!.country, "Kenya");
  assert.deepEqual([r[4].row!.tier, r[4].row!.paymentTerms, r[4].row!.currency, r[4].row!.contactEmail], [undefined, undefined, undefined, undefined]);
});
test("bank details never come in from a file", () => {
  assert.deepEqual(readHeadings(["Name", "IBAN", "Colour"]), { hasName: true, ignored: ["IBAN", "Colour"], bank: true });
  assert.equal(readHeadings(["title"]).hasName, false); assert.equal(readHeadings(["name", "colour"]).bank, false);
  assert.equal(Object.keys(check({ name: "X", iban: "GB00", bankAccountNumber: "1" })[0].row!).some(k => /bank|iban/i.test(k)), false);
});
