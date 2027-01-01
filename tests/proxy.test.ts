import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";

process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://127.0.0.1:9";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "test";

/** What Next passes on to the page, wherever it's hosted. Without it no workspace is found and everyone is signed out. */
const passedOn = async (host: string, headers: Record<string, string> = {}) => {
  const { proxy } = await import("../proxy");
  const res = await proxy(new NextRequest(`https://${host}/login`, { headers: { host, ...headers } }));
  assert.ok(res.headers.get("x-middleware-override-headers")?.split(",").includes("x-tenant-slug"), "sent on with the request");
  return res.headers.get("x-middleware-request-x-tenant-slug");
};
test("the workspace reaches the page, on the request", async () => {
  // The shared address names no workspace: it's the signed-in person's (lib/tenant.ts).
  for (const h of ["app.veltriance.com", "www.app.veltriance.com", "localhost:3000", "127.0.0.1:3000", "veltriance-platform.vercel.app"]) assert.equal(await passedOn(h), "", h);
  assert.equal(await passedOn("acme.app.veltriance.com"), "acme");
  assert.equal(await passedOn("acme.localhost:3000"), "acme");
});
test("a caller can't choose the workspace themselves", async () => {
  assert.equal(await passedOn("acme.app.veltriance.com", { "x-tenant-slug": "other" }), "acme");
  assert.equal(await passedOn("app.veltriance.com", { "x-tenant-slug": "other" }), "");
});
