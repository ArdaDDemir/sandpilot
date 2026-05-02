import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ProvidersResponse } from "@sandpilot/shared";
import { LogoutButton } from "../../logout-button";
import { ProviderCards } from "./provider-cards";

export const dynamic = "force-dynamic";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const getProviders = async () => {
  const cookieHeader = (await cookies()).toString();
  const response = await fetch(`${apiUrl}/providers`, {
    cache: "no-store",
    headers: {
      cookie: cookieHeader
    }
  });

  if (response.status === 401) {
    redirect("/login");
  }

  if (!response.ok) {
    throw new Error("Failed to load providers");
  }

  return (await response.json()) as ProvidersResponse;
};

export default async function ProviderSettingsPage() {
  const { providers } = await getProviders();

  return (
    <main className="shell">
      <section className="header dashboard-header">
        <p className="eyebrow">Settings</p>
        <div>
          <h1>AI Providers</h1>
          <p>
            Connect local provider accounts for future Sandpilot agent sessions.
          </p>
        </div>
        <div className="header-actions">
          <Link className="text-button" href="/dashboard">
            Dashboard
          </Link>
          <LogoutButton />
        </div>
      </section>

      <ProviderCards initialProviders={providers} />
    </main>
  );
}
