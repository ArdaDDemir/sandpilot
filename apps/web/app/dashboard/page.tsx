import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { AuthResponse, ServiceName } from "@sandpilot/shared";
import { AppNav } from "../app-nav";
import { LogoutButton } from "../logout-button";

export const dynamic = "force-dynamic";

type DashboardService = {
  icon: string;
  name: ServiceName | "web";
  label: string;
  meta: string;
  status: string;
  tone: "blue" | "green" | "violet";
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const services: DashboardService[] = [
  {
    icon: "D",
    name: "web",
    label: "Dashboard",
    meta: "Session ready",
    status: "Authenticated",
    tone: "blue"
  },
  {
    icon: "A",
    name: "api",
    label: "API server",
    meta: "Routes online",
    status: "Auth routes available",
    tone: "green"
  },
  {
    icon: "R",
    name: "runner",
    label: "Runner service",
    meta: "Local health",
    status: "Health endpoint available",
    tone: "violet"
  }
];

const getCurrentUser = async () => {
  const cookieHeader = (await cookies()).toString();
  const response = await fetch(`${apiUrl}/auth/me`, {
    cache: "no-store",
    headers: {
      cookie: cookieHeader
    }
  });

  if (!response.ok) {
    return null;
  }

  const body = (await response.json()) as AuthResponse;
  return body.user;
};

export default async function DashboardPage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <main className="shell">
      <section className="header dashboard-header">
        <p className="eyebrow">Early alpha</p>
        <div>
          <h1>Dashboard</h1>
          <p>{user.email}</p>
        </div>
        <AppNav active="dashboard">
          <LogoutButton />
        </AppNav>
      </section>

      <section className="grid" aria-label="Service status">
        {services.map((service) => (
          <article className="panel" key={service.name}>
            <div className="panel-head">
              <span className={`panel-icon panel-icon-${service.tone}`}>
                {service.icon}
              </span>
              <span>{service.label}</span>
            </div>
            <strong>{service.status}</strong>
            <small>{service.meta}</small>
          </article>
        ))}
      </section>

      <section className="workspace">
        <div>
          <h2>Workspace runner</h2>
          <p>
            Docker workspace containers can now be created, started, and stopped
            through the runner lifecycle RPC.
          </p>
        </div>
        <a className="badge" href="/workspaces">
          Open workspaces
        </a>
      </section>

      <section className="dashboard-split" aria-label="Operations overview">
        <article className="dashboard-table-panel">
          <div className="section-toolbar">
            <div>
              <h2>Service matrix</h2>
              <p>Local Sandpilot surfaces and readiness signals.</p>
            </div>
            <span className="status-pill status-connected">online</span>
          </div>
          <div className="service-table" role="table" aria-label="Service matrix">
            {services.map((service) => (
              <div className="service-row" role="row" key={service.name}>
                <span className={`panel-icon panel-icon-${service.tone}`}>
                  {service.icon}
                </span>
                <div>
                  <strong>{service.label}</strong>
                  <small>{service.meta}</small>
                </div>
                <span className="status-pill status-connected">healthy</span>
              </div>
            ))}
          </div>
        </article>

        <article className="dashboard-terminal-panel">
          <div className="section-toolbar">
            <div>
              <h2>Runner console</h2>
              <p>Quick local status preview.</p>
            </div>
            <span className="status-pill status-running">connected</span>
          </div>
          <pre className="terminal-output terminal-preview" aria-label="Runner console preview">
{`$ sandpilot status
[INFO] dashboard authenticated
[INFO] api server reachable at :4000
[INFO] runner service reachable at :4001
[OK] workspace lifecycle RPC ready`}
          </pre>
        </article>
      </section>
    </main>
  );
}
