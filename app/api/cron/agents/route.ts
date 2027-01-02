import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { AGENTS } from "@/lib/agents/registry";
import { untried } from "@/lib/agents/events";
import { sendAgentDigests } from "@/lib/agents/digest";
import { runAgent } from "@/lib/agents/runtime";
import { llmConfigured } from "@/lib/agents/llm";
import { hasModule } from "@/lib/licensing";
import { errorDetail } from "@/lib/errors";
import { expireContracts } from "@/lib/contracts";
import { closeOverdueEvents } from "@/lib/sourcing";
import { runApprovalReminders } from "@/lib/approval-notify";
import { moveWaiting } from "@/lib/request-ready";
import { promptDeliveryConfirmations } from "@/lib/orchestrator";
import { runRiskLifecycle } from "@/lib/risk-lifecycle";
import { runTprm } from "@/lib/tprm/assess";
import { keepErpCurrent } from "@/lib/erp/keep";
import { keepOthersCurrent } from "@/lib/integrations/deliver";
import { refreshRates } from "@/lib/rates";

export const maxDuration = 300;

/**
 * Daily tick (see vercel.json). Vercel calls this with `Authorization: Bearer
 * $CRON_SECRET`. For every org licensed for Agents it runs each scheduled agent
 * whose own module is also licensed. Orgs run one after another so a free-tier
 * LLM's rate limit isn't hit by parallel calls.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from((req.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
  if (!secret || given.length !== Buffer.byteLength(secret) || !timingSafeEqual(given, Buffer.from(secret)))
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const started = Date.now();
  // Deterministic housekeeping first — needs no model, so it runs even if the LLM is down.
  const rates = (await refreshRates())?.asOf ?? null;
  const expired = await expireContracts();
  const closedEvents = await closeOverdueEvents();
  const requests = await moveWaiting().catch(e => { console.error("[cron] waiting requests not moved on:", e); return null; });
  // Approval reminders and escalations are plain rules, so they run even when the AI is unavailable.
  const deliveries = await promptDeliveryConfirmations().catch(e => { console.error("[cron] delivery prompts failed:", e); return null; });
  const approvals = await runApprovalReminders().catch(e => { console.error("[cron] approval reminders failed:", e); return null; });
  const risk = await runRiskLifecycle().catch(e => { console.error("[cron] risk lifecycle failed:", e); return null; });
  const tprm = await runTprm().catch(e => { console.error("[cron] third-party risk failed:", e); return null; });
  const erp = await keepErpCurrent().catch(e => { console.error("[cron] ERP not kept current:", e); return null; });
  const systems = await keepOthersCurrent().catch(e => { console.error("[cron] connected systems not kept current:", e); return null; });
  // Before the agents: a long run could use up the time.
  const digests = await sendAgentDigests().catch(e => { console.error("[cron] agent digests failed:", e); return null; });
  const model = llmConfigured(); // without one, the agents that work by rule still run

  const orgs = await prisma.organization.findMany({
    where: { licensedModules: { has: "AGENTS" } },
    select: { id: true, agentAutonomy: true, licensedModules: true, licenseExpiresAt: true },
  });

  const results: { orgId: string; agent: string; status: string }[] = [];
  for (const org of orgs) {
    if (!hasModule(org, "AGENTS")) continue;
    // Rules first: they take moments. Then anything an agent should have been started for but wasn't, then the daily rounds.
    const mine = AGENTS.filter(g => hasModule(org, g.module) && (g.plan || model)).sort((x, y) => Number(!!y.plan) - Number(!!x.plan) || Number(!!y.backlog) - Number(!!x.backlog));
    for (const def of mine) {
      const jobs: (Record<string, unknown> | undefined)[] = def.backlog ? (await untried(org.id, def).catch(() => [])).slice(0, def.plan ? 50 : 3) : def.schedule === "daily" ? [undefined] : [];
      for (const input of jobs) {
        if (Date.now() - started > 240_000) { results.push({ orgId: org.id, agent: def.key, status: "skipped: time budget" }); continue; }
        try {
          const run = await runAgent(def, org, { trigger: "SCHEDULE", input });
          results.push({ orgId: org.id, agent: def.key, status: run.status });
        } catch (e) {
          results.push({ orgId: org.id, agent: def.key, status: `error: ${errorDetail(e)}` });
        }
      }
    }
  }
  return NextResponse.json({ ran: results.length, ...(!model && { note: "No AI configured, so only the agents that work by rule ran" }), digests, expiredContracts: expired, closedEvents, requests, approvals, deliveries, risk, tprm, erp, systems, rates, results });
}
