import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { AuthResponse, ServiceName } from "@sandpilot/shared";
import { LogoutButton } from "../logout-button";

export const dynamic = "force-dynamic";

type DashboardService = {
  name: ServiceName | "web";
  label: string;
  status: string;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const services: DashboardService[] = [
  { name: "web", label: "Dashboard", status: "Authenticated" },
  { name: "api", label: "API server", status: "Auth routes available" },
  { name: "runner", label: "Runner service", status: "Health endpoint available" }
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
        <div className="header-actions">
          <Link className="text-button" href="/workspaces">
            Workspaces
          </Link>
          <Link className="text-button" href="/settings/providers">
            Providers
          </Link>
          <Link className="text-button" href="/system/diagnostics">
            Diagnostics
          </Link>
          <LogoutButton />
        </div>
      </section>

      <section className="grid" aria-label="Service status">
        {services.map((service) => (
          <article className="panel" key={service.name}>
            <span>{service.label}</span>
            <strong>{service.status}</strong>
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
        <Link className="badge" href="/workspaces">
          Open workspaces
        </Link>
      </section>
    </main>
  );
}
