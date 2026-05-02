-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Provider" AS ENUM ('CODEX', 'CLAUDE', 'OPENCODE', 'GITHUB');

-- CreateEnum
CREATE TYPE "AgentProvider" AS ENUM ('CODEX', 'CLAUDE', 'OPENCODE');

-- CreateEnum
CREATE TYPE "ProviderAccountStatus" AS ENUM ('DISCONNECTED', 'CONNECTING', 'CONNECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "ProviderAuthMode" AS ENUM ('DEVICE_AUTH', 'API_KEY', 'SSH_KEY', 'OAUTH_FILE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ProviderCredentialStorageMode" AS ENUM ('DB_ENCRYPTED', 'LOCAL_SECRET_DIR');

-- CreateEnum
CREATE TYPE "WorkspaceStatus" AS ENUM ('CREATING', 'STOPPED', 'RUNNING', 'ERROR');

-- CreateEnum
CREATE TYPE "AgentSessionStatus" AS ENUM ('STARTING', 'RUNNING', 'STOPPED', 'ERROR');

-- CreateEnum
CREATE TYPE "TerminalStream" AS ENUM ('STDOUT', 'STDERR', 'STDIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "PreviewPortStatus" AS ENUM ('STARTING', 'RUNNING', 'STOPPED', 'ERROR');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "Provider" NOT NULL,
    "status" "ProviderAccountStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "authMode" "ProviderAuthMode" NOT NULL DEFAULT 'UNKNOWN',
    "displayName" TEXT,
    "lastVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderCredential" (
    "id" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "encryptedBlob" TEXT NOT NULL,
    "storageMode" "ProviderCredentialStorageMode" NOT NULL DEFAULT 'DB_ENCRYPTED',
    "secretPath" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "repoUrl" TEXT,
    "defaultBranch" TEXT,
    "containerId" TEXT,
    "volumeName" TEXT,
    "status" "WorkspaceStatus" NOT NULL DEFAULT 'STOPPED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentSession" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "provider" "AgentProvider" NOT NULL,
    "status" "AgentSessionStatus" NOT NULL DEFAULT 'STARTING',
    "branchName" TEXT,
    "worktreePath" TEXT,
    "processId" TEXT,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TerminalEvent" (
    "id" TEXT NOT NULL,
    "agentSessionId" TEXT,
    "workspaceId" TEXT,
    "stream" "TerminalStream" NOT NULL,
    "data" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TerminalEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreviewPort" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "agentSessionId" TEXT,
    "internalPort" INTEGER NOT NULL,
    "hostname" TEXT,
    "status" "PreviewPortStatus" NOT NULL DEFAULT 'STARTING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PreviewPort_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

-- CreateIndex
CREATE INDEX "ProviderAccount_userId_idx" ON "ProviderAccount"("userId");

-- CreateIndex
CREATE INDEX "ProviderAccount_provider_idx" ON "ProviderAccount"("provider");

-- CreateIndex
CREATE INDEX "ProviderAccount_status_idx" ON "ProviderAccount"("status");

-- CreateIndex
CREATE INDEX "ProviderAccount_lastVerifiedAt_idx" ON "ProviderAccount"("lastVerifiedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderCredential_providerAccountId_key" ON "ProviderCredential"("providerAccountId");

-- CreateIndex
CREATE INDEX "ProviderCredential_storageMode_idx" ON "ProviderCredential"("storageMode");

-- CreateIndex
CREATE INDEX "Workspace_userId_idx" ON "Workspace"("userId");

-- CreateIndex
CREATE INDEX "Workspace_status_idx" ON "Workspace"("status");

-- CreateIndex
CREATE INDEX "Workspace_containerId_idx" ON "Workspace"("containerId");

-- CreateIndex
CREATE INDEX "Workspace_volumeName_idx" ON "Workspace"("volumeName");

-- CreateIndex
CREATE INDEX "Workspace_createdAt_idx" ON "Workspace"("createdAt");

-- CreateIndex
CREATE INDEX "AgentSession_workspaceId_idx" ON "AgentSession"("workspaceId");

-- CreateIndex
CREATE INDEX "AgentSession_provider_idx" ON "AgentSession"("provider");

-- CreateIndex
CREATE INDEX "AgentSession_status_idx" ON "AgentSession"("status");

-- CreateIndex
CREATE INDEX "AgentSession_startedAt_idx" ON "AgentSession"("startedAt");

-- CreateIndex
CREATE INDEX "AgentSession_endedAt_idx" ON "AgentSession"("endedAt");

-- CreateIndex
CREATE INDEX "TerminalEvent_agentSessionId_createdAt_idx" ON "TerminalEvent"("agentSessionId", "createdAt");

-- CreateIndex
CREATE INDEX "TerminalEvent_workspaceId_createdAt_idx" ON "TerminalEvent"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "TerminalEvent_stream_idx" ON "TerminalEvent"("stream");

-- CreateIndex
CREATE INDEX "TerminalEvent_createdAt_idx" ON "TerminalEvent"("createdAt");

-- CreateIndex
CREATE INDEX "PreviewPort_workspaceId_idx" ON "PreviewPort"("workspaceId");

-- CreateIndex
CREATE INDEX "PreviewPort_agentSessionId_idx" ON "PreviewPort"("agentSessionId");

-- CreateIndex
CREATE INDEX "PreviewPort_status_idx" ON "PreviewPort"("status");

-- CreateIndex
CREATE INDEX "PreviewPort_hostname_idx" ON "PreviewPort"("hostname");

-- CreateIndex
CREATE UNIQUE INDEX "PreviewPort_workspaceId_internalPort_key" ON "PreviewPort"("workspaceId", "internalPort");

-- AddForeignKey
ALTER TABLE "ProviderAccount" ADD CONSTRAINT "ProviderAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderCredential" ADD CONSTRAINT "ProviderCredential_providerAccountId_fkey" FOREIGN KEY ("providerAccountId") REFERENCES "ProviderAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentSession" ADD CONSTRAINT "AgentSession_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TerminalEvent" ADD CONSTRAINT "TerminalEvent_agentSessionId_fkey" FOREIGN KEY ("agentSessionId") REFERENCES "AgentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TerminalEvent" ADD CONSTRAINT "TerminalEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreviewPort" ADD CONSTRAINT "PreviewPort_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreviewPort" ADD CONSTRAINT "PreviewPort_agentSessionId_fkey" FOREIGN KEY ("agentSessionId") REFERENCES "AgentSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
