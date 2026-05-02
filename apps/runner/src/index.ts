import { getRuntimeConfig } from "@sandpilot/config";
import { createRunnerServer } from "./server.js";

const config = getRuntimeConfig();
const server = await createRunnerServer({
  secretsRoot: config.sandpilotSecretsDir,
  workspaceImage: config.workspaceImage
});

try {
  await server.listen({
    host: "0.0.0.0",
    port: config.runnerPort
  });
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
