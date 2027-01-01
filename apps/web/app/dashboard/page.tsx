import type { Metadata } from "next";
import Link from "next/link";
import type {
  ProvidersResponse,
  SystemDiagnosticsResponse,
  WorkspacesResponse
} from "@sandpilot/shared";
import { AppShell } from "../app-shell";
import { CallSign, Icon } from "../icons";
import { PageHeader } from "../page-header";
import { apiGet } from "../server-api";
import { WorkspaceList } from "../workspaces/workspace-list";
import {
  buildSetupSteps,
  summarizeAccounts,
  summarizeHealth,
  summarizeWorkspaces
} from "./overview-model";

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
  const providers = providersResponse?.providers ?? [];
  const steps = buildSetupSteps({
    providers,
    services,
    workspaceCount: workspaces.length
  });
  const setupComplete = steps.every((step) => step.done);

  return (
    <AppShell active="dashboard">
      <PageHeader
        actions={
          <Link className="button" href="/workspaces">
            <Icon name="plus" />
            New workspace
          </Link>
        }
        title="Dashboard"
      >
        <p>{summarizeWorkspaces(workspaces.map(({ status }) => status))}</p>
      </PageHeader>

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

      <div className="overview">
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

        <aside>
          <section>
            <div className="section-header">
              <h2>Accounts</h2>
              <Link href="/settings/providers">Manage accounts</Link>
            </div>
            <ul className="summary-list">
              {providers.map((provider) => (
                <li key={provider.provider}>
                  <CallSign provider={provider.provider} />
                  <strong>{provider.name}</strong>
                  <span>{summarizeAccounts(provider)}</span>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <div className="section-header">
              <h2>Services</h2>
              <Link href="/system/diagnostics">Open diagnostics</Link>
            </div>
            <ul className="summary-list">
              {services.map((service) => (
                <li key={service.label}>
                  <strong>{service.label}</strong>
                  <span className={`status status-${service.status.toLowerCase()}`}>
                    {service.summary}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
