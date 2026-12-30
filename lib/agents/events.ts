import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { errorDetail } from "@/lib/errors";
import { hasModule } from "@/lib/licensing";
import { llmConfigured } from "@/lib/agents/llm";
import { runAgent, subjectOf, type AgentDef } from "@/lib/agents/runtime";

// How agents start by themselves. When something happens (bidding closes, an invoice doesn't match) the code that did
// it calls `wake`, and the agent runs once the person has had their answer. If that is missed for any reason, the daily
// run finds the same work through the agent's backlog, so nothing depends on a single attempt.

const MAX_TRIES = 3;              // then it's left for a person
const MAX_MODEL_RUNS_A_DAY = 40;  // per workspace, so a burst of events can't use up the AI allowance
const DAY = 86_400_000;

/** `input` names what happened ({ contractId }); the agent's own backlog decides whether that still needs it. Starts after the current response has been sent. Never delays or breaks what the person was doing. */
export function wake(organizationId: string, agentKey: string, input?: Record<string, unknown>): void {
  try { after(() => startAgent(organizationId, agentKey, input).catch(e => console.error(`[agent ${agentKey}]`, errorDetail(e)))); }
  catch { /* not answering a request, e.g. in a script: the daily run picks it up */ }
}

async function startAgent(organizationId: string, agentKey: string, input?: Record<string, unknown>) {
  // Loaded late: the agents use the very modules that wake them.
  const def = (await import("@/lib/agents/registry")).getAgent(agentKey);
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true, agentAutonomy: true, licensedModules: true, licenseExpiresAt: true } });
  if (!def || !org || !hasModule(org, "AGENTS") || !hasModule(org, def.module)) return;
  if (def.backlog && input) {
    const todo = (await untried(org.id, def)).find(i => Object.entries(input).every(([k, v]) => i[k] === v));
    if (!todo) return;
    input = todo;
  }
  if (!def.plan) {
    if (!llmConfigured()) return;
    const used = await prisma.agentRun.count({ where: { organizationId, trigger: "EVENT", llmCalls: { gt: 0 }, startedAt: { gte: new Date(Date.now() - DAY) } } });
    if (used >= MAX_MODEL_RUNS_A_DAY) return;
  }
  await runAgent(def, org, { trigger: "EVENT", input });
}

/** The agent's backlog without what it has already dealt with, has waiting on a person, or has tried often enough. */
export async function untried(organizationId: string, def: AgentDef): Promise<Record<string, unknown>[]> {
  const todo = (await def.backlog?.(organizationId)) ?? [];
  if (todo.length === 0) return [];
  const runs = await prisma.agentRun.findMany({ where: { organizationId, agentKey: def.key, startedAt: { gte: new Date(Date.now() - 30 * DAY) } }, select: { input: true, status: true, _count: { select: { actions: { where: { status: { not: "FAILED" } } } } } } });
  return todo.filter(i => {
    const mine = runs.filter(r => subjectOf(r.input) === subjectOf(i));
    return mine.length < MAX_TRIES && !mine.some(r => r.status === "RUNNING" || r._count.actions > 0);
  });
}
