import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type {
  DiagnosticCheck,
  DiagnosticStatus,
  SystemDiagnosticsResponse
} from "@sandpilot/shared";
import { LogoutButton } from "../../logout-button";

export const dynamic = "force-dynamic";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const statusClassName = (status: DiagnosticStatus) => {
  if (status === "OK") {
    return "status-connected";
  }

  if (status === "WARNING") {
    return "status-connecting";
  }

  return "status-error";
};

const getDiagnostics = async () => {
  const cookieHeader = (await cookies()).toString();
  const response = await fetch(`${apiUrl}/system/diagnostics`, {
    cache: "no-store",
    headers: {
      cookie: cookieHeader
    }
  });

  if (response.status === 401) {
    redirect("/login");
  }

  if (!response.ok) {
    return null;
  }

  return (await response.json()) as SystemDiagnosticsResponse;
};

const DiagnosticCard = ({ check }: { check: DiagnosticCheck }) => {
  return (
    <article className="diagnostic-check">
      <div className="diagnostic-check-header">
        <h2>{check.label}</h2>
        <span className={`status-pill ${statusClassName(check.status)}`}>
          {check.status.toLowerCase()}
        </span>
      </div>
      <p>{check.message}</p>
      {check.fix ? <small>{check.fix}</small> : null}
    </article>
  );
};

export default async function DiagnosticsPage() {
  const diagnostics = await getDiagnostics();

  if (!diagnostics) {
    return (
      <main className="shell">
        <section className="header dashboard-header">
          <p className="eyebrow">System</p>
          <div>
            <h1>Diagnostics</h1>
            <p>Unable to load diagnostics from the API.</p>
          </div>
          <div className="header-actions">
            <Link className="text-button" href="/dashboard">
              Dashboard
            </Link>
            <LogoutButton />
          </div>
        </section>
      </main>
    );
  }

  const runnerChecks = diagnostics.runner?.checks ?? [];

  return (
    <main className="shell">
      <section className="header dashboard-header">
        <p className="eyebrow">System</p>
        <div>
          <h1>Diagnostics</h1>
          <p>Local development readiness checks for Sandpilot.</p>
        </div>
        <div className="header-actions">
          <Link className="text-button" href="/dashboard">
            Dashboard
          </Link>
          <Link className="text-button" href="/workspaces">
            Workspaces
          </Link>
          <LogoutButton />
        </div>
      </section>

      <section className="diagnostics-section">
        <div className="diagnostics-section-header">
          <h2>API checks</h2>
          <p>Checked at {new Date(diagnostics.checkedAt).toLocaleString()}</p>
        </div>
        <div className="diagnostics-grid">
          {diagnostics.checks.map((check) => (
            <DiagnosticCard check={check} key={check.id} />
          ))}
        </div>
      </section>

      <section className="diagnostics-section">
        <div className="diagnostics-section-header">
          <h2>Runner checks</h2>
          <p>
            {diagnostics.runner
              ? `Checked at ${new Date(diagnostics.runner.checkedAt).toLocaleString()}`
              : "Runner diagnostics are unavailable."}
          </p>
        </div>
        <div className="diagnostics-grid">
          {runnerChecks.length > 0 ? (
            runnerChecks.map((check) => (
              <DiagnosticCard check={check} key={check.id} />
            ))
          ) : (
            <article className="diagnostic-check">
              <div className="diagnostic-check-header">
                <h2>Runner service</h2>
                <span className="status-pill status-error">error</span>
              </div>
              <p>Runner diagnostics could not be loaded.</p>
              <small>Start the runner and verify RUNNER_URL in .env.</small>
            </article>
          )}
        </div>
      </section>
    </main>
  );
}
