import { getRuntimeConfig } from "@sandpilot/config";
import { prisma } from "@sandpilot/db";
import { createApiServer } from "./server.js";
import type { AuthUserRecord, AuthUserStore } from "./auth/types.js";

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

const server = await createApiServer({
  config,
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
