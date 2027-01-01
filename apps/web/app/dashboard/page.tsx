import type { Metadata } from "next";
import Link from "next/link";
import type {
  ProvidersResponse,
  SystemDiagnosticsResponse,
  WorkspacesResponse
} from "@sandpilot/shared";
import { AppShell } from "../app-shell";
import { PageHeader } from "../page-header";
import { apiGet } from "../server-api";
import { WorkspaceList } from "../workspaces/workspace-list";
import { buildSetupSteps, summarizeHealth } from "./overview-model";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dashboard" };

const recentWorkspaceCount = 6;

export default async function DashboardPage() {
  const [workspacesResponse, providersResponse, diagnostics] = await Promise.all([
    apiGet<WorkspacesResponse>("/workspaces"),
    apiGet<ProvidersResponse>("/providers"),
    apiGet<SystemDiagnosticsResponse>("/system/diagnostics")
  ]);

  if (!workspacesResponse) {
    throw new Error("Failed to load workspaces");
  }

  const { workspaces } = workspacesResponse;
  const services = summarizeHealth(diagnostics);
  const steps = buildSetupSteps({
    providers: providersResponse?.providers ?? [],
    services,
    workspaceCount: workspaces.length
  });
  const setupComplete = steps.every((step) => step.done);

  return (
    <AppShell active="dashboard">
      <PageHeader title="Dashboard" />

      <ul aria-label="Service health" className="health">
        {services.map((service) => (
          <li className={`health-${service.status.toLowerCase()}`} key={service.label}>
            <strong>{service.label}</strong>
            <span>{service.summary}</span>
          </li>
        ))}
      </ul>

      {setupComplete ? null : (
        <section>
          <h2>Finish setting up</h2>
          <ol className="setup">
            {steps.map((step) => (
              <li className={step.done ? "setup-done" : undefined} key={step.label}>
                <div>
                  <strong>{step.label}</strong>
                  <p>{step.detail}</p>
                </div>
                {step.done ? (
                  <span className="status status-running">Done</span>
                ) : (
                  <Link href={step.href}>{step.action}</Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <div className="section-header">
          <h2>Recent workspaces</h2>
          <Link href="/workspaces">
            {workspaces.length > recentWorkspaceCount
              ? `View all ${workspaces.length}`
              : "Manage workspaces"}
          </Link>
        </div>
        <WorkspaceList initialWorkspaces={workspaces.slice(0, recentWorkspaceCount)} />
      </section>
    </AppShell>
  );
}
