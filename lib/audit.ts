import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type AuditAction =
  | "CREATED" | "UPDATED" | "DELETED" | "SUBMITTED" | "APPROVED"
  | "REJECTED" | "SENT" | "CANCELLED" | "UPLOADED" | "LOGIN" | "VIEWED" | "AI_READ";

export type AuditEntity =
  | "REQUISITION" | "PURCHASE_ORDER" | "SUPPLIER" | "USER" | "ROLE"
  | "WORKSPACE" | "LOOKUP" | "APPROVAL_RULE" | "APPROVAL_GROUP" | "CUSTOM_FIELD" | "CATALOG"
  | "POLICY" | "BUDGET" | "API_CLIENT" | "INTEGRATION" | "COA" | "LICENSE" | "AGENT" | "CONTRACT" | "CONTRACT_CLAUSE" | "SOURCING" | "INVOICE" | "GOODS_RECEIPT";

export interface AuditEvent {
  organizationId: string;
  userId?: string;
  userName?: string;
  action: AuditAction;
  entity: AuditEntity;
  entityId?: string;
  entityLabel?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}

const auditIntegrationId: Record<string, string> = {};

// The audit trail piggybacks on the generic Integration/IntegrationLog tables
// (key="audit_log") rather than a dedicated model. Integration has no `type`/
// `provider` field and IntegrationLog has no `organizationId`/`status`/`request`/
// `response`/`duration` fields — this previously referenced columns that don't
// exist in the schema, so every logAudit() call silently no-op'd via the catch below.
async function getAuditIntegration(organizationId: string): Promise<string> {
  if (auditIntegrationId[organizationId]) return auditIntegrationId[organizationId];
  // Two first events at once must both be kept, so the second finds what the first made.
  const where = { organizationId_key: { organizationId, key: "audit_log" } };
  const existing = await prisma.integration.findUnique({ where })
    ?? await prisma.integration.create({ data: { organizationId, key: "audit_log", name: "Audit Log", status: "CONNECTED" } }).catch(() => prisma.integration.findUniqueOrThrow({ where }));
  auditIntegrationId[organizationId] = existing.id;
  return existing.id;
}

export async function logAudit(event: AuditEvent): Promise<void> {
  try {
    const integrationId = await getAuditIntegration(event.organizationId);
    await prisma.integrationLog.create({
      data: {
        integrationId,
        level: "INFO",
        event: `${event.entity}.${event.action}`,
        message: `${event.action} ${event.entity}${event.entityLabel ? `: ${event.entityLabel}` : ""}`,
        meta: {
          userId: event.userId,
          userName: event.userName,
          entity: event.entity,
          entityId: event.entityId,
          entityLabel: event.entityLabel,
          action: event.action,
          details: (event.details || {}) as Prisma.InputJsonObject,
          ipAddress: event.ipAddress,
          timestamp: new Date().toISOString(),
        },
      },
    });
  } catch (e) {
    // Never throw from audit — silent fail
    console.error("[audit]", e instanceof Error ? e.message : e);
  }
}

/** The trail, newest first. `q` looks for a person's name or a record's. Throws rather than pretending nothing happened. */
export async function getAuditLogs(
  organizationId: string,
  opts: { limit?: number; entity?: string; entityId?: string; action?: string; q?: string; before?: Date } = {}
) {
  const q = opts.q?.trim();
  const logs = await prisma.integrationLog.findMany({
    where: {
      integration: { organizationId, key: "audit_log" },
      // Events are ENTITY.ACTION. Matching the whole name keeps CONTRACT from bringing CONTRACT_CLAUSE along.
      AND: [
        ...(opts.entity ? [{ event: { startsWith: `${opts.entity}.` } }] : []),
        ...(opts.action ? [{ event: { endsWith: `.${opts.action}` } }] : []),
        ...(q ? [{ OR: [{ message: { contains: q, mode: "insensitive" as const } }, { meta: { path: ["userName"], string_contains: q, mode: "insensitive" as const } }] }] : []),
      ],
      // The record's id lives inside the JSON, so one record's own history is found there.
      ...(opts.entityId ? { meta: { path: ["entityId"], equals: opts.entityId } } : {}),
      ...(opts.before && { createdAt: { lt: opts.before } }),
    },
    orderBy: { createdAt: "desc" },
    take: opts.limit || 100,
  });
  return logs.map(l => ({ id: l.id, event: l.event, status: "SUCCESS", createdAt: l.createdAt, request: l.meta as Record<string, unknown> }));
}
