import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionFrom } from "./connection.js";

const url = "postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot";

test("passes the schema of the URL to the driver", () => {
  const [pool, options] = connectionFrom(`${url}?schema=other`);

  assert.equal((pool as { connectionString: string }).connectionString, `${url}?schema=other`);
  assert.deepEqual(options, { schema: "other" });
});

test("uses the default schema when the URL names none", () => {
  assert.equal(connectionFrom(url)[1], undefined);
});

test("gives up when the database does not answer", () => {
  const [pool] = connectionFrom(url);

  assert.equal((pool as { connectionTimeoutMillis: number }).connectionTimeoutMillis, 5_000);
});

test("says what to do when the URL is missing", () => {
  assert.throws(() => connectionFrom(undefined), /DATABASE_URL is missing/);
});
