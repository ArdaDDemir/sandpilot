import { getRuntimeConfig } from "@sandpilot/config";
import { Prisma, prisma } from "@sandpilot/db";
import { createApiServer } from "./server.js";
import type {
  AuditEventRecord,
  AuditEventStore
} from "./audit-events/types.js";
import type {
  AgentSessionRecord,
  AgentSessionStore
} from "./agent-sessions/types.js";
import type { AuthUserRecord, AuthUserStore } from "./auth/types.js";
import { createRunnerNoticeSubscription } from "./notifications/agent-notices.js";
import type { PushSubscriptionStore } from "./notifications/types.js";
import type {
  PreviewPortRecord,
  PreviewPortStore,
  PreviewPortWithContainerRecord
} from "./preview-ports/types.js";
import type {
  ProviderAccountRecord,
  ProviderAccountStore
} from "./providers/types.js";
import type {
  AgentProvider,
  AgentSessionStatus,
  AiProvider,
  PreviewPortStatus,
  WorkspaceStatus
} from "@sandpilot/shared";
import type { WorkspaceRecord, WorkspaceStore } from "./workspaces/types.js";

const config = getRuntimeConfig();

const userStore: AuthUserStore = {
  async createUser(input): Promise<AuthUserRecord> {
    return prisma.user.create({
      data: input
    });
  },
  async createInitialUser(input): Promise<AuthUserRecord | null> {
    return prisma.$transaction(
      async (transaction) => {
        const existingUserCount = await transaction.user.count();

        if (existingUserCount > 0) {
          return null;
        }

        return transaction.user.create({
          data: input
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
      }
    );
  },
  async findUserByEmail(email): Promise<AuthUserRecord | null> {
    return prisma.user.findUnique({
      where: {
        email
      }
    });
  },
  async findUserById(id): Promise<AuthUserRecord | null> {
    return prisma.user.findUnique({
      where: {
        id
      }
    });
  }
};

const toProviderRecord = (
  account: Awaited<ReturnType<typeof prisma.providerAccount.findFirst>> & {
    credential?: { id: string } | null;
  }
): ProviderAccountRecord => {
  if (!account) {
    throw new Error("Provider account was not found");
  }

  return {
    id: account.id,
    userId: account.userId,
    provider: account.provider as AiProvider,
    status: account.status,
    authMode: account.authMode,
    displayName: account.displayName,
    lastVerifiedAt: account.lastVerifiedAt,
    hasCredential: Boolean(account.credential),
    createdAt: account.createdAt,
    updatedAt: account.updatedAt
  };
};

const providerStore: ProviderAccountStore = {
  async listForUser(userId): Promise<ProviderAccountRecord[]> {
    const accounts = await prisma.providerAccount.findMany({
      where: {
        userId
      },
      include: {
        credential: {
          select: {
            id: true
          }
        }
      }
    });

    return accounts.map(toProviderRecord);
  },
  async startConnect(userId, provider, authMode): Promise<ProviderAccountRecord> {
    const account = await prisma.providerAccount.upsert({
      where: {
        userId_provider: {
          userId,
          provider
        }
      },
      update: {
        authMode,
        status: "CONNECTING"
      },
      create: {
        authMode,
        provider,
        status: "CONNECTING",
        userId
      },
      include: {
        credential: {
          select: {
            id: true
          }
        }
      }
    });

    return toProviderRecord(account);
  },
  async disconnect(userId, provider): Promise<ProviderAccountRecord> {
    const account = await prisma.$transaction(async (transaction) => {
      const providerAccount = await transaction.providerAccount.upsert({
        where: {
          userId_provider: {
            userId,
            provider
          }
        },
        update: {
          status: "DISCONNECTED"
        },
        create: {
          authMode: "UNKNOWN",
          provider,
          status: "DISCONNECTED",
          userId
        }
      });

      await transaction.providerCredential.deleteMany({
        where: {
          providerAccountId: providerAccount.id
        }
      });

      return transaction.providerAccount.findUniqueOrThrow({
        where: {
          id: providerAccount.id
        },
        include: {
          credential: {
            select: {
              id: true
            }
          }
        }
      });
    });

    return toProviderRecord(account);
  },
  async getCredential(userId, provider) {
    const credential = await prisma.providerCredential.findFirst({
      select: {
        encryptedBlob: true,
        storageMode: true
      },
      where: {
        providerAccount: {
          provider,
          status: "CONNECTED",
          userId
        }
      }
    });

    return credential
      ? {
          encryptedBlob: credential.encryptedBlob,
          storageMode: credential.storageMode
        }
      : null;
  },
  async connectWithCredential(
    userId,
    provider,
    authMode,
    credential
  ): Promise<ProviderAccountRecord> {
    const account = await prisma.$transaction(async (transaction) => {
      const providerAccount = await transaction.providerAccount.upsert({
        where: {
          userId_provider: {
            userId,
            provider
          }
        },
        update: {
          authMode,
          displayName: credential.displayName,
          lastVerifiedAt: new Date(),
          status: "CONNECTED"
        },
        create: {
          authMode,
          displayName: credential.displayName,
          lastVerifiedAt: new Date(),
          provider,
          status: "CONNECTED",
          userId
        }
      });

      await transaction.providerCredential.upsert({
        where: {
          providerAccountId: providerAccount.id
        },
        update: {
          encryptedBlob: credential.encryptedBlob,
          secretPath: null,
          storageMode: credential.storageMode
        },
        create: {
          encryptedBlob: credential.encryptedBlob,
          providerAccountId: providerAccount.id,
          secretPath: null,
          storageMode: credential.storageMode
        }
      });

      return transaction.providerAccount.findUniqueOrThrow({
        where: {
          id: providerAccount.id
        },
        include: {
          credential: {
            select: {
              id: true
            }
          }
        }
      });
    });

    return toProviderRecord(account);
  },
  async updateStatus(userId, provider, status): Promise<ProviderAccountRecord> {
    const account = await prisma.$transaction(async (transaction) => {
      const updated = await transaction.providerAccount.update({
        where: {
          userId_provider: {
            userId,
            provider
          }
        },
        data: {
          lastVerifiedAt: status === "CONNECTED" ? new Date() : undefined,
          status
        }
      });

      if (provider === "CODEX" && status === "CONNECTED") {
        await transaction.providerCredential.upsert({
          where: {
            providerAccountId: updated.id
          },
          update: {
            encryptedBlob: "",
            secretPath: null,
            storageMode: "LOCAL_SECRET_DIR"
          },
          create: {
            encryptedBlob: "",
            providerAccountId: updated.id,
            secretPath: null,
            storageMode: "LOCAL_SECRET_DIR"
          }
        });
      }

      return transaction.providerAccount.findUniqueOrThrow({
        where: {
          id: updated.id
        },
        include: {
          credential: {
            select: {
              id: true
            }
          }
        }
      });
    });

    return toProviderRecord(account);
  }
};

const toWorkspaceRecord = (
  workspace: Awaited<ReturnType<typeof prisma.workspace.findFirst>>
): WorkspaceRecord => {
  if (!workspace) {
    throw new Error("Workspace was not found");
  }

  return {
    id: workspace.id,
    userId: workspace.userId,
    name: workspace.name,
    repoUrl: workspace.repoUrl,
    defaultBranch: workspace.defaultBranch,
    containerId: workspace.containerId,
    volumeName: workspace.volumeName,
    status: workspace.status as WorkspaceStatus,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt
  };
};

const workspaceStore: WorkspaceStore = {
  async create(input): Promise<WorkspaceRecord> {
    const workspace = await prisma.workspace.create({
      data: {
        name: input.name,
        repoUrl: input.repoUrl,
        status: "CREATING",
        userId: input.userId
      }
    });

    return toWorkspaceRecord(workspace);
  },
  async delete(workspaceId): Promise<WorkspaceRecord | null> {
    const workspace = await prisma.workspace.findUnique({
      where: {
        id: workspaceId
      }
    });

    if (!workspace) {
      return null;
    }

    await prisma.$transaction(async (transaction) => {
      await transaction.terminalEvent.deleteMany({
        where: {
          OR: [
            {
              workspaceId
            },
            {
              agentSession: {
                workspaceId
              }
            }
          ]
        }
      });
      await transaction.previewPort.deleteMany({
        where: {
          workspaceId
        }
      });
      await transaction.agentSession.deleteMany({
        where: {
          workspaceId
        }
      });
      await transaction.workspace.delete({
        where: {
          id: workspaceId
        }
      });
    });

    return toWorkspaceRecord(workspace);
  },
  async findForUser(userId, workspaceId): Promise<WorkspaceRecord | null> {
    const workspace = await prisma.workspace.findFirst({
      where: {
        id: workspaceId,
        userId
      }
    });

    return workspace ? toWorkspaceRecord(workspace) : null;
  },
  async listForUser(userId): Promise<WorkspaceRecord[]> {
    const workspaces = await prisma.workspace.findMany({
      orderBy: {
        createdAt: "desc"
      },
      where: {
        userId
      }
    });

    return workspaces.map(toWorkspaceRecord);
  },
  async markError(workspaceId): Promise<WorkspaceRecord> {
    const workspace = await prisma.workspace.update({
      data: {
        status: "ERROR"
      },
      where: {
        id: workspaceId
      }
    });

    return toWorkspaceRecord(workspace);
  },
  async recordSystemEvent(workspaceId, data): Promise<void> {
    await prisma.terminalEvent.create({
      data: {
        data,
        stream: "SYSTEM",
        workspaceId
      }
    });
  },
  async updateAfterCreate(workspaceId, data): Promise<WorkspaceRecord> {
    const workspace = await prisma.workspace.update({
      data: {
        containerId: data.containerId,
        defaultBranch: data.defaultBranch,
        status: data.status,
        volumeName: data.volumeName
      },
      where: {
        id: workspaceId
      }
    });

    return toWorkspaceRecord(workspace);
  },
  async updateStatus(workspaceId, status): Promise<WorkspaceRecord> {
    const workspace = await prisma.workspace.update({
      data: {
        status
      },
      where: {
        id: workspaceId
      }
    });

    return toWorkspaceRecord(workspace);
  }
};

const toAuditEventRecord = (
  event: Awaited<ReturnType<typeof prisma.auditEvent.findFirst>>
): AuditEventRecord => {
  if (!event) {
    throw new Error("Audit event was not found");
  }

  return {
    id: event.id,
    userId: event.userId,
    workspaceId: event.workspaceId,
    action: event.action,
    subjectType: event.subjectType,
    subjectId: event.subjectId,
    metadata: event.metadata as Record<string, unknown> | null,
    createdAt: event.createdAt
  };
};

const auditEventStore: AuditEventStore = {
  async create(input): Promise<AuditEventRecord> {
    const event = await prisma.auditEvent.create({
      data: {
        action: input.action,
        metadata:
          input.metadata === undefined
            ? undefined
            : (input.metadata as Prisma.InputJsonValue),
        subjectId: input.subjectId ?? null,
        subjectType: input.subjectType,
        userId: input.userId,
        workspaceId: input.workspaceId ?? null
      }
    });

    return toAuditEventRecord(event);
  },
  async listForWorkspace(userId, workspaceId, limit): Promise<AuditEventRecord[]> {
    const events = await prisma.auditEvent.findMany({
      orderBy: {
        createdAt: "desc"
      },
      take: limit,
      where: {
        userId,
        workspaceId
      }
    });

    return events.map(toAuditEventRecord);
  }
};

const toAgentSessionRecord = (
  session: Awaited<ReturnType<typeof prisma.agentSession.findFirst>>
): AgentSessionRecord => {
  if (!session) {
    throw new Error("Agent session was not found");
  }

  return {
    id: session.id,
    workspaceId: session.workspaceId,
    provider: session.provider as AgentProvider,
    status: session.status as AgentSessionStatus,
    branchName: session.branchName,
    worktreePath: session.worktreePath,
    processId: session.processId,
    providerSessionId: session.providerSessionId,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt
  };
};

const agentSessionStore: AgentSessionStore = {
  async create(input): Promise<AgentSessionRecord> {
    const session = await prisma.agentSession.create({
      data: {
        provider: input.provider,
        status: "STARTING",
        workspaceId: input.workspaceId
      }
    });

    return toAgentSessionRecord(session);
  },
  async findActiveForWorkspace(workspaceId): Promise<AgentSessionRecord | null> {
    const session = await prisma.agentSession.findFirst({
      where: {
        status: {
          in: ["STARTING", "RUNNING"]
        },
        workspaceId
      }
    });

    return session ? toAgentSessionRecord(session) : null;
  },
  async findForWorkspace(workspaceId, agentSessionId): Promise<AgentSessionRecord | null> {
    const session = await prisma.agentSession.findFirst({
      where: {
        id: agentSessionId,
        workspaceId
      }
    });

    return session ? toAgentSessionRecord(session) : null;
  },
  async findNoticeSubject(agentSessionId) {
    const session = await prisma.agentSession.findUnique({
      select: {
        provider: true,
        workspace: {
          select: { id: true, name: true, status: true, userId: true }
        }
      },
      where: {
        id: agentSessionId
      }
    });

    return session
      ? {
          provider: session.provider as AgentProvider,
          userId: session.workspace.userId,
          workspaceId: session.workspace.id,
          workspaceName: session.workspace.name,
          workspaceStatus: session.workspace.status as WorkspaceStatus
        }
      : null;
  },
  async listForWorkspace(workspaceId): Promise<AgentSessionRecord[]> {
    const sessions = await prisma.agentSession.findMany({
      orderBy: {
        createdAt: "desc"
      },
      where: {
        workspaceId
      }
    });

    return sessions.map(toAgentSessionRecord);
  },
  async listEventsForSession(workspaceId, agentSessionId) {
    return prisma.terminalEvent.findMany({
      orderBy: {
        createdAt: "asc"
      },
      take: 1000,
      where: {
        agentSessionId,
        workspaceId
      }
    });
  },
  async recordEventForSession(input): Promise<void> {
    await prisma.terminalEvent.create({
      data: {
        agentSessionId: input.agentSessionId,
        data: input.data,
        stream: input.stream,
        workspaceId: input.workspaceId
      }
    });
  },
  async updateProviderSessionId(agentSessionId, providerSessionId) {
    const session = await prisma.agentSession.update({
      data: {
        providerSessionId
      },
      where: {
        id: agentSessionId
      }
    });

    return toAgentSessionRecord(session);
  },
  async updateStatus(agentSessionId, status, data = {}): Promise<AgentSessionRecord> {
    const session = await prisma.agentSession.update({
      data: {
        endedAt: data.endedAt,
        processId: data.processId,
        providerSessionId: data.providerSessionId,
        startedAt: data.startedAt,
        status
      },
      where: {
        id: agentSessionId
      }
    });

    return toAgentSessionRecord(session);
  }
};

const toPreviewPortRecord = (
  previewPort: Awaited<ReturnType<typeof prisma.previewPort.findFirst>>
): PreviewPortRecord => {
  if (!previewPort) {
    throw new Error("Preview port was not found");
  }

  return {
    id: previewPort.id,
    workspaceId: previewPort.workspaceId,
    internalPort: previewPort.internalPort,
    hostname: previewPort.hostname,
    status: previewPort.status as PreviewPortStatus,
    createdAt: previewPort.createdAt,
    updatedAt: previewPort.updatedAt
  };
};

const previewPortStore: PreviewPortStore = {
  async create(input): Promise<PreviewPortRecord> {
    const previewPort = await prisma.previewPort.upsert({
      where: {
        workspaceId_internalPort: {
          workspaceId: input.workspaceId,
          internalPort: input.internalPort
        }
      },
      update: {
        hostname: input.hostname,
        status: input.status
      },
      create: {
        hostname: input.hostname,
        internalPort: input.internalPort,
        status: input.status,
        workspaceId: input.workspaceId
      }
    });

    return toPreviewPortRecord(previewPort);
  },
  async deleteForWorkspace(workspaceId, previewPortId): Promise<PreviewPortRecord | null> {
    const previewPort = await prisma.previewPort.findFirst({
      where: {
        id: previewPortId,
        workspaceId
      }
    });

    if (!previewPort) {
      return null;
    }

    await prisma.previewPort.delete({
      where: {
        id: previewPort.id
      }
    });

    return toPreviewPortRecord(previewPort);
  },
  async findForUser(userId, previewPortId): Promise<PreviewPortWithContainerRecord | null> {
    const previewPort = await prisma.previewPort.findFirst({
      where: {
        id: previewPortId,
        workspace: {
          userId
        }
      },
      include: {
        workspace: {
          select: {
            containerId: true
          }
        }
      }
    });

    return previewPort
      ? {
          ...toPreviewPortRecord(previewPort),
          containerId: previewPort.workspace.containerId
        }
      : null;
  },
  async listForWorkspace(workspaceId): Promise<PreviewPortRecord[]> {
    const previewPorts = await prisma.previewPort.findMany({
      orderBy: {
        createdAt: "desc"
      },
      where: {
        workspaceId
      }
    });

    return previewPorts.map(toPreviewPortRecord);
  }
};

const pushSubscriptionStore: PushSubscriptionStore = {
  async delete(userId, endpoint) {
    await prisma.pushSubscription.deleteMany({
      where: {
        endpoint,
        userId
      }
    });
  },
  async listForUser(userId) {
    return prisma.pushSubscription.findMany({
      select: {
        auth: true,
        endpoint: true,
        p256dh: true
      },
      where: {
        userId
      }
    });
  },
  async save(userId, subscription) {
    await prisma.pushSubscription.upsert({
      create: {
        ...subscription,
        userId
      },
      update: {
        ...subscription,
        userId
      },
      where: {
        endpoint: subscription.endpoint
      }
    });
  }
};

const server = await createApiServer({
  auditEventStore,
  agentSessionStore,
  config,
  diagnosticChecks: {
    async checkDatabase() {
      await prisma.$queryRaw`SELECT 1`;
    }
  },
  previewPortStore,
  providerStore,
  pushSubscriptionStore,
  subscribeToAgentNotices: createRunnerNoticeSubscription(
    config.runnerUrl,
    config.runnerToken
  ),
  userStore,
  workspaceStore
});

try {
  await server.listen({
    host: config.apiHost ?? "0.0.0.0",
    port: config.apiPort
  });
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
