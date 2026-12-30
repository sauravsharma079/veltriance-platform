import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { hasModule } from "@/lib/licensing";
import { publicBaseUrl } from "@/lib/contracts";
import { describeAction } from "@/lib/agents/describe";

const DAY = 86_400_000, CRON_HOUR = 3; // see vercel.json

/** Pure. The day up to the last 03:00 UTC. The daily job starts at a slightly different minute each time; fixed ends mean nothing is told twice or missed. */
export function digestWindow(now: Date) {
  const to = new Date(Math.floor((now.getTime() - CRON_HOUR * 3_600_000) / DAY) * DAY + CRON_HOUR * 3_600_000);
  return { gte: new Date(to.getTime() - DAY), lt: to };
}

/** "Act, then tell me": one email a day with what the agents did on their own, and what still waits. Nothing to say, no email. */
export async function sendAgentDigests(now = new Date()): Promise<number> {
  const orgs = await prisma.organization.findMany({ where: { agentAutonomy: "ACT_NOTIFY", licensedModules: { has: "AGENTS" } }, select: { id: true, name: true, licensedModules: true, licenseExpiresAt: true } });
  let sent = 0;
  for (const org of orgs.filter(o => hasModule(o, "AGENTS"))) {
    const [done, waiting] = await Promise.all([
      prisma.agentAction.findMany({ where: { organizationId: org.id, status: "EXECUTED", decidedById: null, createdAt: digestWindow(now) }, orderBy: { createdAt: "asc" }, take: 40 }),
      prisma.agentAction.count({ where: { organizationId: org.id, status: "PENDING" } }),
    ]);
    if (done.length === 0) continue;
    const people = await prisma.user.findMany({ where: { organizationId: org.id, role: { in: ["PROCUREMENT", "ADMIN"] }, authId: { not: null }, NOT: { authId: { startsWith: "pending_" } } }, select: { name: true, email: true } });
    const text = `Since yesterday your agents did this on their own:\n\n${done.map(a => `  • ${describeAction(a).title}${a.rationale ? `\n    Why: ${a.rationale}` : ""}`).join("\n")}\n\n${waiting ? `${waiting} more ${waiting === 1 ? "is" : "are"} waiting for your decision.\n\n` : ""}See everything here:\n${publicBaseUrl()}/dashboard/agents\n\n${org.name}`;
    for (const p of people) if ((await sendEmail({ to: p.email, subject: `Your agents did ${done.length} thing${done.length === 1 ? "" : "s"} for you`, text: `Hello ${p.name},\n\n${text}` })).sent) sent++;
  }
  return sent;
}
