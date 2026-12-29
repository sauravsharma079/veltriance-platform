import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isOperatorSecret, operatorPageReady, operatorSession, OPERATOR_COOKIE, OPERATOR_HOURS } from "@/lib/operator";

export async function POST(req: NextRequest) {
  if (!operatorPageReady()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => null);
  if (typeof body?.code !== "string" || !isOperatorSecret(body.code)) return NextResponse.json({ error: "That code isn't right." }, { status: 401 });
  (await cookies()).set(OPERATOR_COOKIE, operatorSession(), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: OPERATOR_HOURS * 3600 });
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  (await cookies()).delete(OPERATOR_COOKIE);
  return NextResponse.json({ ok: true });
}
