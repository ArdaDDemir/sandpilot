-- An account is now a row, so rows that only remembered "disconnected" go away.
-- They hold no credential.
DELETE FROM "ProviderAccount" AS account
WHERE NOT EXISTS (
    SELECT 1 FROM "ProviderCredential" WHERE "providerAccountId" = account."id"
);

DROP INDEX "ProviderAccount_userId_provider_key";

ALTER TABLE "ProviderAccount" ADD COLUMN "label" TEXT;

-- Existing Codex logins stay in the directory that they already have. Each new one
-- gets its own.
UPDATE "ProviderCredential" AS credential
SET "secretPath" = 'codex'
FROM "ProviderAccount" AS account
WHERE credential."providerAccountId" = account."id"
  AND account."provider" = 'CODEX'
  AND credential."storageMode" = 'LOCAL_SECRET_DIR';

-- No foreign key: the id stays when the account is removed, so that resuming the session
-- asks for another account.
ALTER TABLE "AgentSession" ADD COLUMN "providerAccountId" TEXT;

-- Until now there was one account per agent, so it is the one that a session used.
UPDATE "AgentSession" AS session
SET "providerAccountId" = account."id"
FROM "Workspace" AS workspace, "ProviderAccount" AS account
WHERE workspace."id" = session."workspaceId"
  AND account."userId" = workspace."userId"
  AND account."provider"::text = session."provider"::text
  AND account."status" = 'CONNECTED';
