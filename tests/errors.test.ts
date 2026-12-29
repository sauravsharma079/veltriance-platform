import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { SORRY, errorDetail, errorMessage, problem } from "../lib/errors";
import { theirReason } from "../lib/erp/sync";

const make = (message: string, extra: object = {}) => Object.assign(new Error(message), extra);

test("technical text never reaches the person", () => {
  for (const e of [
    make("\nInvalid `prisma.supplier.create()` invocation:\n\nUnique constraint failed", { name: "PrismaClientKnownRequestError", code: "P2010" }),
    make("Cannot read properties of undefined (reading 'id')", { name: "TypeError" }), make("fetch failed"), make("connect ECONNREFUSED 10.0.0.1:5432", { code: "ECONNREFUSED" }),
    make("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"), make("Groq 400: json_validate_failed"), make("Set GROQ_API_KEY first"), make("{}", { name: "AuthRetryableFetchError" }),
    "", null, undefined, 42, {},
  ]) assert.equal(errorMessage(e), SORRY);
  assert.equal(errorMessage(make("fetch failed"), "Couldn't save the contract"), "Couldn't save the contract");
});

test("messages we wrote pass through unchanged", () => {
  for (const m of ["This contract is closed", "That email address already belongs to a Veltriance account. Use a different one.", "PO-2026-0012 was already cancelled", "Currency is a three-letter code, like INR", "The PAN and GST numbers don't match", "Enter an amount > 0 and < 100"])
    assert.equal(errorMessage(make(m)), m);
});

test("known problems get their own words", () => {
  assert.match(errorMessage(make("x", { code: "P2002", name: "PrismaClientKnownRequestError" })), /already in use/);
  assert.match(errorMessage(make("x", { code: "P2024" })), /busy/);
  assert.match(errorMessage(make("Failed to fetch", { name: "TypeError" })), /Check your connection/);
  assert.match(errorMessage(make("Invalid login credentials", { name: "AuthApiError", code: "invalid_credentials" })), /don't match/);
});

test("the log keeps the detail", () => {
  assert.equal(errorDetail(make("a\n  b", { name: "TypeError", cause: new Error("socket closed") })), "TypeError: a b (socket closed)");
});

test("form problems name the field in plain words", () => {
  const first = (schema: z.ZodType, value: unknown) => { const r = schema.safeParse(value); assert.ok(!r.success); return problem(r.error); };
  assert.equal(first(z.object({ invoiceNumber: z.string() }), {}), "Fill in the invoice number");
  assert.equal(first(z.object({ supplierId: z.string().min(1) }), { supplierId: "" }), "Fill in the supplier");
  assert.equal(first(z.object({ password: z.string().min(8) }), { password: "abc" }), "Use at least 8 characters for the password");
  assert.equal(first(z.object({ lines: z.array(z.object({ unitPrice: z.number().nonnegative() })) }), { lines: [{ unitPrice: -1 }] }), "Check the unit price. It's too low");
  assert.equal(first(z.object({ email: z.email("That email address isn't valid") }), { email: "x" }), "That email address isn't valid");
  assert.equal(first(z.object({ role: z.enum(["A", "B"]) }), { role: "C" }), "Check the role");
  assert.equal(first(z.object({ a: z.string() }), null), "Fill in the form");
});

test("another system's reason is shown only when a person can read it", () => {
  assert.equal(theirReason('{"error":{"message":"Tax ID is missing"}}'), " It said: Tax ID is missing");
  for (const t of ["<html><body>500</body></html>", "", '{"message":"SQLSTATE\\n at line 4"}', "null", '{"error":{"code":4}}']) assert.equal(theirReason(t), "");
});
