import { NextResponse } from "next/server";
import { rateUnrated } from "@/lib/risk-lifecycle";
import { onboardingAccess } from "@/lib/supplier-access";

/** Rates every supplier in the workspace that has no rating yet. */
export async function POST() {
  const a = await onboardingAccess();
  return "error" in a ? a.error : NextResponse.json({ rated: await rateUnrated(a.org.id) });
}
