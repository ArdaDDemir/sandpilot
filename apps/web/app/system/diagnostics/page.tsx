import type { Metadata } from "next";
import type { DiagnosticCheck, SystemDiagnosticsResponse } from "@sandpilot/shared";
import { AppShell } from "../../app-shell";
import { PageHeader } from "../../page-header";
import { apiGet } from "../../server-api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Diagnostics" };

const statusLabels = { ERROR: "Error", OK: "OK", WARNING: "Warning" } as const;
const severity = { ERROR: 0, WARNING: 1, OK: 2 } as const;

const summaryFor = (checks: DiagnosticCheck[]) => {
  const errors = checks.filter((check) => check.status === "ERROR").length;
  const warnings = checks.filter((check) => check.status === "WARNING").length;

  if (errors === 0 && warnings === 0) {
    return `All ${checks.length} checks passed.`;
  }

  return [
    errors > 0 ? `${errors} ${errors === 1 ? "error" : "errors"}` : null,
    warnings > 0 ? `${warnings} ${warnings === 1 ? "warning" : "warnings"}` : null,
    `${checks.length - errors - warnings} passed`
  ]
    .filter(Boolean)
    .join(", ");
};

function CheckList({ checks, title }: { checks: DiagnosticCheck[]; title: string }) {
  const sorted = [...checks].sort(
    (left, right) => severity[left.status] - severity[right.status]
  );

  return (
    <section>
      <h2>{title}</h2>
      <ul className="checks">
        {sorted.map((check) => (
          <li key={check.id}>
            <span className={`status status-${check.status.toLowerCase()}`}>
              {statusLabels[check.status]}
            </span>
            <strong>{check.label}</strong>
            <div>
              <p>{check.message}</p>
              {check.fix && check.status !== "OK" ? <pre>{check.fix}</pre> : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function DiagnosticsPage() {
  const diagnostics = await apiGet<SystemDiagnosticsResponse>("/system/diagnostics");

  if (!diagnostics) {
    throw new Error("Failed to load diagnostics");
  }

  const runnerChecks = diagnostics.runner?.checks ?? [];

  return (
    <AppShell active="diagnostics">
      <PageHeader title="Diagnostics">
        <p>{summaryFor([...diagnostics.checks, ...runnerChecks])}</p>
      </PageHeader>
      <CheckList checks={diagnostics.checks} title="API and configuration" />
      {runnerChecks.length > 0 ? (
        <CheckList checks={runnerChecks} title="Runner host" />
      ) : null}
    </AppShell>
  );
}
