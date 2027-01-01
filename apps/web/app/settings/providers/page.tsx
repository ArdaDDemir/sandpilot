import type { Metadata } from "next";
import type { ProvidersResponse } from "@sandpilot/shared";
import { AppShell } from "../../app-shell";
import { PageHeader } from "../../page-header";
import { apiGet } from "../../server-api";
import { AccountsView } from "./accounts-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Accounts" };

export default async function AccountsPage() {
  const response = await apiGet<ProvidersResponse>("/providers");

  if (!response) {
    throw new Error("Failed to load accounts");
  }

  return (
    <AppShell active="accounts">
      <PageHeader title="Accounts">
        <p>
          Add as many accounts as you own for each agent, and choose one when you start or
          resume a session. Sandpilot never switches between them by itself. Keys stay on this
          server and are never sent back to the browser.
        </p>
      </PageHeader>
      <AccountsView initialProviders={response.providers} />
    </AppShell>
  );
}
