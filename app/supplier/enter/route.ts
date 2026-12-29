import { NextRequest, NextResponse } from "next/server";
import { sessionCookie, supplierForContact, verifyLoginToken } from "@/lib/supplier-session";

export async function GET(req: NextRequest) {
  const c = verifyLoginToken(req.nextUrl.searchParams.get("t") ?? "");
  const ok = c && await supplierForContact(c.s, c.m);
  const res = NextResponse.redirect(new URL(ok ? "/supplier" : "/supplier?expired=1", req.nextUrl.origin));
  if (c && ok) { const k = sessionCookie(c.s, c.m); res.cookies.set(k.name, k.value, k.options); }
  return res;
}
