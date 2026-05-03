-- Add provider-native session ids so stopped Codex sessions can be resumed.
ALTER TABLE "AgentSession" ADD COLUMN "providerSessionId" TEXT;

CREATE INDEX "AgentSession_providerSessionId_idx" ON "AgentSession"("providerSessionId");
