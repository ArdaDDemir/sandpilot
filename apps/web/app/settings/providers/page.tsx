import type { Metadata } from "next";
import type { ProvidersResponse } from "@sandpilot/shared";
import { AppShell } from "../../app-shell";
import { PageHeader } from "../../page-header";
import { apiGet } from "../../server-api";
import { ProviderCards } from "./provider-cards";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Providers" };

export default async function ProviderSettingsPage() {
  const response = await apiGet<ProvidersResponse>("/providers");

  if (!response) {
    throw new Error("Failed to load providers");
  }

  return (
    <AppShell active="providers">
      <PageHeader title="Providers">
        <p>
          Connect the accounts your workspaces use. Credentials stay on this server
          and are never sent back to the browser.
        </p>
      </PageHeader>
      <ProviderCards initialProviders={response.providers} />
    </AppShell>
  );
}
