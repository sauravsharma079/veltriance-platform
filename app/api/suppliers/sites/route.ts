import { NextResponse } from "next/server";
import { orgAccess } from "@/lib/org-access";
import { siteChoices } from "@/lib/supplier-sites-server";

/** Suppliers with more than one site to order from, for the request form. Where the sites are, not who works there. */
export async function GET() {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  return NextResponse.json({ choices: await siteChoices(a.org.id, false) });
}
