import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { errorMessage } from "@/lib/errors";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const LIFETIME_SEC = 3600;

/** OAuth 2.0 client credentials: swaps a client's id and secret for a token that lasts an hour. Only the token's hash is stored. */
export async function POST(req: NextRequest) {
  try {
    const raw = await req.text();
    let body: Record<string, unknown>;
    try { body = (req.headers.get("content-type") ?? "").includes("application/json") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)); }
    catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }
    const { grant_type, client_id, client_secret, scope } = body ?? {};
    if (grant_type !== "client_credentials") return NextResponse.json({ error: "unsupported_grant_type" }, { status: 400 });
    if (typeof client_id !== "string" || typeof client_secret !== "string" || !client_id || !client_secret)
      return NextResponse.json({ error: "invalid_request", error_description: "client_id and client_secret required" }, { status: 400 });

    const client = await prisma.apiClient.findFirst({ where: { clientId: client_id, active: true } });
    const good = client && timingSafeEqual(Buffer.from(sha256(client_secret)), Buffer.from(client.clientSecretHash.padEnd(64).slice(0, 64)));
    if (!client || !good) return NextResponse.json({ error: "invalid_client", error_description: "Invalid client credentials" }, { status: 401 });

    const requested = typeof scope === "string" && scope.trim() ? scope.trim().split(/\s+/) : client.scopes;
    const scopes = requested.filter(s => client.scopes.includes(s));
    if (scopes.length === 0) return NextResponse.json({ error: "invalid_scope" }, { status: 400 });

    const token = `vlt_${randomBytes(32).toString("hex")}`;
    await prisma.apiToken.create({ data: { apiClientId: client.id, tokenHash: sha256(token), scopes, expiresAt: new Date(Date.now() + LIFETIME_SEC * 1000) } });
    await prisma.apiClient.update({ where: { id: client.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
    return NextResponse.json({ access_token: token, token_type: "Bearer", expires_in: LIFETIME_SEC, scope: scopes.join(" ") }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[oauth2/token]", errorMessage(e));
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
