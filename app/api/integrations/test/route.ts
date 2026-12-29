import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { orgAccess } from "@/lib/org-access";
import { INTEGRATION_CATALOG, canTestConnection } from "@/lib/integrations-catalog";
import { testConnection } from "@/lib/erp/sync";

const schema = z.object({ key: z.string(), config: z.record(z.string(), z.string().max(4000)).default({}) });

/** Contacts the other system with the details typed in or, when the form is empty, the ones already saved. Nothing is stored or sent. */
export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["ADMIN"] });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const def = INTEGRATION_CATALOG.find(d => d.key === parsed.data.key);
  if (!def) return NextResponse.json({ error: "Unknown integration" }, { status: 400 });
  if (!canTestConnection(def.key)) return NextResponse.json({ error: `${def.name} can't be tested from here.` }, { status: 422 });

  // Saved details are used all together or not at all, so a saved password never goes to a newly typed address.
  let config: Record<string, unknown> = parsed.data.config;
  if (!Object.values(parsed.data.config).some(v => v.trim())) {
    const saved = await prisma.integration.findUnique({ where: { organizationId_key: { organizationId: a.org.id, key: def.key } }, select: { config: true } });
    if (saved?.config) config = saved.config as Record<string, unknown>;
  }
  const missing = def.fields.filter(f => f.required && !(typeof config[f.key] === "string" && (config[f.key] as string).trim()));
  if (missing.length) return NextResponse.json({ error: `Fill in ${missing.map(f => f.label).join(", ")} first.` }, { status: 422 });
  return NextResponse.json(await testConnection(def.name, config));
}
