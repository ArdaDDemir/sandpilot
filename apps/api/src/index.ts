import { getRuntimeConfig } from "@sandpilot/config";
import { prisma } from "@sandpilot/db";
import { createApiServer } from "./server.js";
import type { AuthUserRecord, AuthUserStore } from "./auth/types.js";
import type {
  ProviderAccountRecord,
  ProviderAccountStore
} from "./providers/types.js";
import type { AiProvider } from "@sandpilot/shared";

const config = getRuntimeConfig();

const userStore: AuthUserStore = {
  async createUser(input): Promise<AuthUserRecord> {
    return prisma.user.create({
      data: input
    });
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
  async startConnect(userId, provider): Promise<ProviderAccountRecord> {
    const account = await prisma.providerAccount.upsert({
      where: {
        userId_provider: {
          userId,
          provider
        }
      },
      update: {
        authMode: "UNKNOWN",
        status: "CONNECTING"
      },
      create: {
        authMode: "UNKNOWN",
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
  async updateStatus(userId, provider, status): Promise<ProviderAccountRecord> {
    const account = await prisma.providerAccount.update({
      where: {
        userId_provider: {
          userId,
          provider
        }
      },
      data: {
        status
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
  }
};

const server = await createApiServer({
  config,
  providerStore,
  userStore
});

try {
  await server.listen({
    host: "0.0.0.0",
    port: config.apiPort
  });
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
