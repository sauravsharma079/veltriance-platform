import { test } from "node:test";
import assert from "node:assert/strict";
import { safePath } from "../lib/safe-path";
import { authIdFor, isParked } from "../lib/user-status";
import { limitFor } from "../lib/rate-limit";
import { signLink, verifyLink } from "../lib/signed-links";

test("a redirect target only ever stays inside the app", () => {
  assert.equal(safePath("/dashboard/suppliers?x=1"), "/dashboard/suppliers?x=1");
  for (const bad of [null, "", "dashboard", "//evil.com", "/\\evil.com", "@evil.com", ".evil.com", "https://evil.com", "/a\nb"]) assert.equal(safePath(bad), "/dashboard");
});

test("deactivating someone parks their sign-in, and reactivating restores it", () => {
  const off = authIdFor("INACTIVE", "abc");
  assert.notEqual(off, "abc");
  assert.ok(isParked(off) && off!.startsWith("pending_") && off!.endsWith("abc"));
  assert.equal(authIdFor("INACTIVE", off), off);
  assert.equal(authIdFor("ACTIVE", off), "abc");
  assert.equal(authIdFor("ACTIVE", "abc"), "abc");
  assert.equal(authIdFor("INACTIVE", null), null);
  assert.equal(authIdFor("ACTIVE", "pending_someone_123"), "pending_someone_123");
});

test("sign-in and account-creating endpoints are rate limited", () => {
  for (const p of ["/api/oauth2/token", "/api/organizations", "/api/orgs", "/api/auth/forgot-password", "/api/supplier/login", "/api/public/approve/x"]) assert.ok(limitFor(p, "POST"), p);
});

test("links can't be signed or checked without the server's secret", () => {
  const was = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-secret";
  const t = signLink("receive", { p: "1" }, 1);
  assert.ok(verifyLink(t, "receive"));
  assert.equal(verifyLink(t, "approve"), null);
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.throws(() => verifyLink(t, "receive"));
  if (was) process.env.SUPABASE_SERVICE_ROLE_KEY = was;
});
