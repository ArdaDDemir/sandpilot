import type { AgentProvider, ProviderAccount, ProviderCard } from "@sandpilot/shared";

/** The value of the select for the sign-in that Claude Code keeps in a workspace. */
export const workspaceSignIn = "";

const accountsOf = (providers: ProviderCard[], agent: AgentProvider): ProviderAccount[] =>
  providers.find(({ provider }) => provider === agent)?.accounts ?? [];

const isUsable = ({ status }: ProviderAccount) => status === "CONNECTED";

export const accountOptions = (providers: ProviderCard[], agent: AgentProvider) => [
  ...accountsOf(providers, agent).map((account) => ({
    disabled: !isUsable(account),
    label: isUsable(account) ? account.label : `${account.label} (not connected)`,
    value: account.id
  })),
  ...(agent === "CLAUDE"
    ? [{ disabled: false, label: "Sign in inside this workspace", value: workspaceSignIn }]
    : [])
];

/**
 * The first account that can be used, until someone wants a certain one. That one is never
 * replaced by another, which could be billed to someone else. Returns null when there is
 * nothing to start with.
 */
export const selectedAccount = (
  providers: ProviderCard[],
  agent: AgentProvider,
  wanted: string | null
) => {
  const usable = accountOptions(providers, agent).filter(({ disabled }) => !disabled);
  const chosen = wanted === null ? usable[0] : usable.find(({ value }) => value === wanted);

  return chosen?.value ?? null;
};

/** Opens the panel on an agent that is ready to start. */
export const firstReadyAgent = (agents: AgentProvider[], providers: ProviderCard[]) =>
  agents.find((agent) => accountsOf(providers, agent).some(isUsable)) ?? agents[0]!;

/** Names the account of a past session, unless it was removed. */
export const accountLabelOf = (
  providers: ProviderCard[],
  agent: AgentProvider,
  accountId: string | null
) => accountsOf(providers, agent).find(({ id }) => id === accountId)?.label ?? null;
