import type { AgentDef } from "@/lib/agents/runtime";
import { documentChaser } from "@/lib/agents/definitions/document-chaser";
import { contractNegotiator } from "@/lib/agents/definitions/contract-negotiator";
import { contractRenewalWatch } from "@/lib/agents/definitions/contract-renewal-watch";
import { rfqAssistant } from "@/lib/agents/definitions/rfq-assistant";
import { bidEvaluator } from "@/lib/agents/definitions/bid-evaluator";
import { onboardingAgent } from "@/lib/agents/definitions/onboarding-agent";
import { supplierInvitations } from "@/lib/agents/definitions/supplier-invitations";
import { requestReviewer } from "@/lib/agents/definitions/request-reviewer";
import { orderFollowUp } from "@/lib/agents/definitions/order-follow-up";
import { invoiceResolver } from "@/lib/agents/definitions/invoice-resolver";

// Every agent the platform ships. Add new ones here; the cron job, run API,
// approval inbox and dashboard all pick them up from this list.
export const AGENTS: AgentDef[] = [requestReviewer, supplierInvitations, onboardingAgent, documentChaser, rfqAssistant, bidEvaluator, contractNegotiator, contractRenewalWatch, orderFollowUp, invoiceResolver];

export function getAgent(key: string): AgentDef | undefined {
  return AGENTS.find(a => a.key === key);
}
