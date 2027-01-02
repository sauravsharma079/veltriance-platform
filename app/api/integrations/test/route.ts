import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { orgAccess } from "@/lib/org-access";
import { publicBaseUrl } from "@/lib/contracts";
import { defOf } from "@/lib/integrations-catalog";
import { say } from "@/lib/integrations/chat";
import { settle } from "@/lib/integrations/config";
import { CONNECTORS } from "@/lib/integrations/connectors";
import { ioFor, plainly } from "@/lib/integrations/deliver";
import { unseal } from "@/lib/integrations/vault";
import { testConnection } from "@/lib/erp/sync";

const schema = z.object({ key: z.string(), config: z.record(z.string(), z.string().max(4000)).default({}) });

/** Contacts the other system with the details typed in or, when the form is empty, the ones already saved. No record is sent; a channel gets a short hello. */
export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["ADMIN"] });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const def = defOf(parsed.data.key);
  if (!def) return NextResponse.json({ error: "Unknown integration" }, { status: 400 });

  const row = await prisma.integration.findUnique({ where: { organizationId_key: { organizationId: a.org.id, key: def.key } }, select: { id: true, config: true } });
  const saved = row ? unseal(row.config) : null, typed = Object.values(parsed.data.config).some(v => v.trim());
  if (row && !saved && !typed) return NextResponse.json({ error: "The saved details can't be opened any more. Enter them again." }, { status: 422 });
  const r = typed ? settle(def, parsed.data.config, saved) : saved && Object.keys(saved).length ? { config: saved } : settle(def, {}, null);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: 422 });
  const { config } = r;
  if (def.via === "relay") return NextResponse.json(await testConnection(def.name, config));

  // Trying out details can use up the refresh token. The one that replaces it goes where the old one came from.
  const token = config.refreshToken, own = !!row && !!saved && (!typed || (saved.refreshToken === token && saved.clientId === config.clientId));
  try {
    if (def.via === "chat") {
      await say(def.key, config, { title: "Ocriwa is connected", text: `${a.org.name} will post news here: requests that need approval, decisions, orders, and invoices that need a look.`, path: "/home", button: "Open Ocriwa" }, `${publicBaseUrl(new URL(req.url).origin)}/home`);
      return NextResponse.json({ ok: true, message: "A short message is in the channel now. Check that it's the right one." });
    }
    const io = ioFor(own ? row : null, own && saved ? saved : config), message = await CONNECTORS[def.key].test(config, io);
    return NextResponse.json({ ok: true, message, ...(!own && config.refreshToken !== token && { replaced: { refreshToken: config.refreshToken } }) });
  } catch (e) {
    return NextResponse.json({ ok: false, message: plainly(e, def.name), ...(!own && config.refreshToken !== token && { replaced: { refreshToken: config.refreshToken } }) });
  }
}
