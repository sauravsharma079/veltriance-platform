import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { verifySvix, verifySlack, parseSender, stripQuoted, isAutoReply } from "@/lib/inbound-verify";
import { missingFrom, type Extraction } from "@/lib/intake-agent";

const NOW = 1_800_000_000;
const svix = (secret: string, id: string, ts: number, body: string) => `v1,${createHmac("sha256", Buffer.from(secret.replace("whsec_", ""), "base64")).update(`${id}.${ts}.${body}`).digest("base64")}`;

test("svix: accepts a valid signature, rejects tampering, replays and missing headers", () => {
  const secret = "whsec_" + Buffer.from("topsecretkey").toString("base64"), body = '{"a":1}';
  const sig = svix(secret, "msg_1", NOW, body);
  assert.equal(verifySvix({ secret, id: "msg_1", timestamp: String(NOW), signature: sig, body, nowSec: NOW }), true);
  assert.equal(verifySvix({ secret, id: "msg_1", timestamp: String(NOW), signature: `v1,AAAA ${sig}`, body, nowSec: NOW }), true); // key rotation: any listed signature
  assert.equal(verifySvix({ secret, id: "msg_1", timestamp: String(NOW), signature: sig, body: '{"a":2}', nowSec: NOW }), false);
  assert.equal(verifySvix({ secret, id: "msg_1", timestamp: String(NOW), signature: sig, body, nowSec: NOW + 3600 }), false);
  assert.equal(verifySvix({ secret, id: null, timestamp: String(NOW), signature: sig, body, nowSec: NOW }), false);
  assert.equal(verifySvix({ secret: "whsec_" + Buffer.from("other").toString("base64"), id: "msg_1", timestamp: String(NOW), signature: sig, body, nowSec: NOW }), false);
});

test("slack: valid, wrong secret, stale, tampered", () => {
  const secret = "s3cret", body = "text=hi&user_id=U1";
  const sig = `v0=${createHmac("sha256", secret).update(`v0:${NOW}:${body}`).digest("hex")}`;
  assert.equal(verifySlack({ secret, timestamp: String(NOW), signature: sig, body, nowSec: NOW }), true);
  assert.equal(verifySlack({ secret: "nope", timestamp: String(NOW), signature: sig, body, nowSec: NOW }), false);
  assert.equal(verifySlack({ secret, timestamp: String(NOW), signature: sig, body, nowSec: NOW + 400 }), false);
  assert.equal(verifySlack({ secret, timestamp: String(NOW), signature: sig, body: body + "x", nowSec: NOW }), false);
  assert.equal(verifySlack({ secret, timestamp: null, signature: sig, body, nowSec: NOW }), false);
});

test("email helpers", () => {
  assert.equal(parseSender("Priya S <Priya@X.com>"), "priya@x.com");
  assert.equal(parseSender(["a@b.co"]), "a@b.co");
  assert.equal(parseSender("nonsense"), null);
  assert.equal(stripQuoted("Need 5 chairs\n\nOn Mon, Bob wrote:\n> old"), "Need 5 chairs");
  assert.equal(stripQuoted("Need 5 chairs\n-- \nPriya"), "Need 5 chairs");
  assert.equal(isAutoReply("Out of office: back Monday", "a@b.co"), true);
  assert.equal(isAutoReply("Hi", "noreply@x.com"), true);
  assert.equal(isAutoReply("10 laptops", "priya@x.com"), false);
});

const ex = (o: Partial<Extraction> = {}): Extraction => ({ understood: true, answers: {}, title: "Laptops", category: "IT Hardware", priority: "MEDIUM", lines: [{ description: "Laptop", quantity: 10, unitPrice: 60000 }], ...o });
test("completeness: complete, unknown category, missing price/quantity/lines", () => {
  assert.deepEqual(missingFrom(ex(), ["IT Hardware"]), { category: "IT Hardware", problems: [] });
  assert.equal(missingFrom(ex({ category: "it hardware" }), ["IT Hardware"]).category, "IT Hardware");
  assert.equal(missingFrom(ex({ category: "Snacks" }), ["IT Hardware"]).problems.length, 1);
  assert.equal(missingFrom(ex({ lines: [{ description: "Laptop", quantity: 10, unitPrice: null }] }), ["IT Hardware"]).problems.length, 1);
  assert.equal(missingFrom(ex({ lines: [{ description: "Laptop", quantity: null, unitPrice: 5 }] }), ["IT Hardware"]).problems.length, 1);
  assert.equal(missingFrom(ex({ lines: [] }), ["IT Hardware"]).problems.length, 1);
  assert.equal(missingFrom(ex({ category: null }), []).category, "General"); // org with no category list
});
