import path from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // next dev would otherwise write an AGENTS.md into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  transpilePackages: ["@sandpilot/shared"],
  turbopack: {
    root: workspaceRoot
  }
};

export default nextConfig;
