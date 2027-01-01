import type {
  DiagnosticCheck,
  DiagnosticStatus,
  ProviderSummary,
  SystemDiagnosticsResponse
} from "@sandpilot/shared";

export type ServiceHealth = {
  label: string;
  status: DiagnosticStatus;
  summary: string;
};

export type SetupStep = {
  action: string;
  detail: string;
  done: boolean;
  href: string;
  label: string;
};

const summaries: Record<DiagnosticStatus, string> = {
  ERROR: "Not working",
  OK: "Working",
  WARNING: "Needs attention"
};

/** Reports only what the diagnostics actually measured. */
export const summarizeHealth = (
  diagnostics: SystemDiagnosticsResponse | null
): ServiceHealth[] => {
  const checks = new Map<string, DiagnosticCheck>(
    [...(diagnostics?.checks ?? []), ...(diagnostics?.runner?.checks ?? [])].map(
      (check) => [check.id, check]
    )
  );
  const services: Array<[string, string]> = [
    ["API", "api"],
    ["Database", "database"],
    ["Runner", "runner"],
    ["Docker", "docker"],
    ["Workspace image", "workspace-image"]
  ];

  return services.map(([label, id]) => {
    const status = checks.get(id)?.status;

    return status
      ? { label, status, summary: summaries[status] }
      : { label, status: "WARNING", summary: "Not checked" };
  });
};

export const buildSetupSteps = ({
  providers,
  services,
  workspaceCount
}: {
  providers: ProviderSummary[];
  services: ServiceHealth[];
  workspaceCount: number;
}): SetupStep[] => [
  {
    action: "Open diagnostics",
    detail: "The runner, Docker and the workspace image must be ready.",
    done: services.every((service) => service.status === "OK"),
    href: "/system/diagnostics",
    label: "Get every service working"
  },
  {
    action: "Open providers",
    detail: "Codex, Claude Code and OpenCode run in your workspaces with your own account.",
    done: providers.some(
      (item) => item.provider !== "GITHUB" && item.status === "CONNECTED"
    ),
    href: "/settings/providers",
    label: "Connect a coding agent"
  },
  {
    action: "Create a workspace",
    detail: "Start from a Git repository or an empty folder.",
    done: workspaceCount > 0,
    href: "/workspaces",
    label: "Create a workspace"
  }
];
