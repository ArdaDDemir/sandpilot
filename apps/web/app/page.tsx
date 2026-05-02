import type { ServiceName } from "@sandpilot/shared";

type DashboardService = {
  name: ServiceName | "web";
  label: string;
  status: string;
};

const services: DashboardService[] = [
  { name: "web", label: "Dashboard", status: "Ready" },
  { name: "api", label: "API server", status: "Health endpoint available" },
  { name: "runner", label: "Runner service", status: "Health endpoint available" }
];

export default function DashboardPage() {
  return (
    <main className="shell">
      <section className="header">
        <p className="eyebrow">Early alpha</p>
        <div>
          <h1>Sandpilot</h1>
          <p>
            A self-hosted control plane for coding agents, isolated workspaces,
            provider sessions, diffs, previews, and Git handoff.
          </p>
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
            Docker workspace execution and agent sessions are intentionally out
            of scope for this scaffold.
          </p>
        </div>
        <span className="badge">Not implemented yet</span>
      </section>
    </main>
  );
}
