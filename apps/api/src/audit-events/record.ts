import type { FastifyBaseLogger } from "fastify";
import type { AuditEventStore, CreateAuditEventInput } from "./types.js";

export const recordAuditEvent = async (
  auditEventStore: AuditEventStore | undefined,
  logger: FastifyBaseLogger,
  input: CreateAuditEventInput
) => {
  if (!auditEventStore) {
    return;
  }

  try {
    await auditEventStore.create(input);
  } catch (error) {
    logger.error({ action: input.action, error }, "failed to record audit event");
  }
};
