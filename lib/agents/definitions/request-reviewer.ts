import type { AgentDef } from "@/lib/agents/runtime";
import { prisma } from "@/lib/prisma";
import { requestBrief } from "@/lib/request-brief";

/** Looks a new request up against past purchases. The same facts reach the approver by email and beside the decision. */
export const requestReviewer: AgentDef = {
  key: "request-reviewer",
  title: "Request Reviewer",
  description: "Checks each new request against past purchases: the price last paid, a likely duplicate, a contract already in place, a preferred supplier passed over. Approvers see what it found next to their decision.",
  module: "INTAKE_TO_PO", stage: "request", starts: "When a request is submitted",
  schedule: null, maxSteps: 1, instructions: "", kickoff: () => "", tools: [],
  launch: { label: "See requests", href: "/dashboard/requisitions" },
  async plan(ctx, input) {
    const req = await prisma.requisition.findFirst({ where: { id: String(input?.requisitionId ?? ""), organizationId: ctx.organizationId }, select: { id: true, requisitionNumber: true } });
    if (!req) return { actions: [], summary: "That request no longer exists." };
    const facts = await requestBrief(req.id, ctx.organizationId);
    return { actions: [], summary: `${req.requisitionNumber}: ${facts.length ? facts.map(f => f.text).join(" ") : "nothing unusual compared with past purchases."}` };
  },
};
