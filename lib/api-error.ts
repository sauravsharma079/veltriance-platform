import { NextResponse } from "next/server";
import { errorDetail, errorMessage } from "@/lib/errors";

/** The one way a route reports that it broke: the detail goes to the log, plain words go to the person. Never answer a failure with an empty list. */
export function failed(where: string, e: unknown, fallback?: string, status = 500): NextResponse {
  console.error(`[${where}]`, errorDetail(e));
  return NextResponse.json({ error: errorMessage(e, fallback) }, { status });
}
