import { NextResponse } from "next/server";
import { getCurrentSlug } from "@/lib/tenant";

/** Public. Says which workspace this web address names, so we can tell whether a workspace's own address reaches us (lib/own-address.ts). */
export const GET = async () => NextResponse.json({ workspace: await getCurrentSlug() });
