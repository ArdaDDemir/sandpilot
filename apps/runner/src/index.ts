import { getRuntimeConfig } from "@sandpilot/config";
import { createRunnerServer } from "./server.js";
import { formatPortInUseMessage, isPortInUseError } from "./startup/port-errors.js";

const shutdownTimeoutMs = 5_000;

const config = getRuntimeConfig();
const server = await createRunnerServer({
  authToken: config.runnerToken,
  secretsRoot: config.sandpilotSecretsDir,
  workspaceAllowedHosts: config.workspaceAllowedHosts,
  workspaceImage: config.workspaceImage
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    setTimeout(() => process.exit(0), shutdownTimeoutMs).unref();
    void server.close().finally(() => process.exit(0));
  });
}

try {
  await server.listen({
    host: config.runnerHost ?? "127.0.0.1",
    port: config.runnerPort
  });
} catch (error) {
  if (isPortInUseError(error)) {
    const message = formatPortInUseMessage(config.runnerPort);
    console.error(message);
    server.log.error(message);
  } else {
    server.log.error(error);
  }
  process.exit(1);
}
