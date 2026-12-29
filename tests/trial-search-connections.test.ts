import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { trialDaysLeft, trialEnd, upgradeNeedsEndDate } from "../lib/trial";
import { literalMatch, readWorkspaceQuery } from "../lib/workspace-address";
import { isInternalAddress, sendOutbound } from "../lib/erp/outbound";
import { readTestAnswer } from "../lib/erp/test-result";
import { canTestConnection } from "../lib/integrations-catalog";
import { planLabel } from "../lib/license-catalog";

test("a trial lasts 14 days, and other plans aren't trials", () => {
  const now = new Date("2026-12-29T10:00:00Z"), end = trialEnd(now);
  assert.equal(end.toISOString(), "2027-01-12T10:00:00.000Z");
  assert.equal(trialDaysLeft({ plan: "TRIAL", licenseExpiresAt: end }, now), 14);
  assert.equal(trialDaysLeft({ plan: "TRIAL", licenseExpiresAt: end }, new Date("2027-01-12T09:00:00Z")), 1);
  assert.equal(trialDaysLeft({ plan: "TRIAL", licenseExpiresAt: end }, end), null);
  assert.equal(trialDaysLeft({ plan: "PROCURE_PLUS", licenseExpiresAt: null }, now), null);
  assert.equal(trialDaysLeft({ plan: "FULL_SUITE", licenseExpiresAt: end }, now), null);
  assert.equal(planLabel("TRIAL"), "Trial");
});

test("upgrading a trial must say when the licence ends", () => {
  assert.equal(upgradeNeedsEndDate("TRIAL", "FULL_SUITE", false), true);
  assert.equal(upgradeNeedsEndDate("TRIAL", "FULL_SUITE", true), false);
  assert.equal(upgradeNeedsEndDate("TRIAL", undefined, false), false);
  assert.equal(upgradeNeedsEndDate("PROCURE_PLUS", "FULL_SUITE", false), false);
});

test("a workspace can be typed as a name, an address or a link, and wildcards are plain text", () => {
  assert.deepEqual(readWorkspaceQuery(" Acme Ltd "), { name: "Acme Ltd", slug: null });
  for (const t of ["acme", "ACME", "acme.app.veltriance.com", "https://acme.app.veltriance.com/login"]) assert.equal(readWorkspaceQuery(t).slug, "acme", t);
  for (const t of ["%%", "__", ""]) assert.equal(readWorkspaceQuery(t).slug, null, t);
  assert.equal(literalMatch("%a_b\\"), "\\%a\\_b\\\\");
});

test("requests never go to private or internal addresses", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "nonsense"]) assert.equal(isInternalAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700:4700::1111"]) assert.equal(isInternalAddress(ip), false, ip);
  for (const u of ["http://127.0.0.1:1", "http://2130706433", "http://0x7f.1", "http://[::1]", "http://[::ffff:127.0.0.1]", "http://localhost:1"]) await assert.rejects(sendOutbound(u, { method: "GET" }), /private network/, u);
  await assert.rejects(sendOutbound("file:///etc/passwd", { method: "GET" }), /https/);
  await assert.rejects(sendOutbound("nope", { method: "GET" }), /full web address/);
});

test("answers are passed on, redirects aren't followed, silence is an error", async () => {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization ?? ""}`);
    if (req.url === "/slow") return;
    if (req.url === "/moved") { res.writeHead(302, { Location: "/ok" }); return res.end(); }
    let b = ""; req.on("data", c => b += c); req.on("end", () => res.end(`got:${b}`));
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, o = { allowInternal: true };
  try {
    assert.deepEqual(await sendOutbound(`${base}/ok`, { method: "POST", body: "é1", headers: { Authorization: "Bearer x" }, ...o }), { status: 200, text: "got:é1" });
    assert.equal((await sendOutbound(`${base}/moved`, { method: "POST", body: "bank", ...o })).status, 302);
    await assert.rejects(sendOutbound(`${base}/slow`, { method: "GET", timeoutMs: 200, ...o }), /in time/);
    assert.deepEqual(seen, ["POST /ok Bearer x", "POST /moved ", "GET /slow "]);
  } finally { server.closeAllConnections(); server.close(); }
});

test("a test only claims what the answer shows", () => {
  for (const s of [200, 204, 405]) assert.equal(readTestAnswer("SAP", s).ok, true, String(s));
  for (const s of [301, 302, 400, 401, 403, 404, 429, 500, 503]) assert.equal(readTestAnswer("SAP", s).ok, false, String(s));
  assert.match(readTestAnswer("SAP", 401).message, /refused these sign-in details/);
  assert.equal(canTestConnection("sap_s4"), true);
  for (const k of ["netsuite", "slack", "coupa", "xero", "unknown"]) assert.equal(canTestConnection(k), false, k);
});
