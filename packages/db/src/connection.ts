import type { PrismaPg } from "@prisma/adapter-pg";

type AdapterArguments = ConstructorParameters<typeof PrismaPg>;

/** The driver reads everything from the URL but the schema, and waits forever by default. */
export const connectionFrom = (databaseUrl: string | undefined): AdapterArguments => {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is missing. Copy .env.example to .env and keep it set.");
  }

  const schema = new URL(databaseUrl).searchParams.get("schema");

  return [
    {
      connectionString: databaseUrl,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 300_000
    },
    schema ? { schema } : undefined
  ];
};
