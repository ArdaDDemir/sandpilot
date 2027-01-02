import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts"
  },
  datasource: {
    // Not env(), which also fails for commands that need no database, such as generate.
    url: process.env.DATABASE_URL
  }
});
