import {
  agentNames,
  maxAccountLabelLength,
  type AgentCredential,
  type AgentProvider,
  type AiProvider,
  type ProviderAccount,
  type ProviderAccountKind
} from "@sandpilot/shared";
import { agentCredentialFor } from "./agent-keys.js";
import type { ProviderAccountRecord, ProviderAccountStore } from "./types.js";

type NamedAccount = Pick<
  ProviderAccountRecord,
  "authMode" | "displayName" | "label" | "provider"
>;

export const accountKind = ({
  authMode
}: Pick<ProviderAccountRecord, "authMode">): ProviderAccountKind =>
  authMode === "API_KEY" ? "API_KEY" : "LOGIN";

const defaultLabel = (account: Omit<NamedAccount, "label">) => {
  if (account.provider === "GITHUB") {
    return account.displayName ?? "GitHub";
  }

  if (accountKind(account) === "API_KEY") {
    return `${account.displayName ?? agentNames[account.provider]} key`;
  }

  return account.provider === "CODEX" ? "ChatGPT login" : "Claude subscription";
};

export const accountLabel = (account: NamedAccount) => account.label ?? defaultLabel(account);

/** Adds a number when an account of the same agent already has the name. */
export const freeLabel = (
  accounts: NamedAccount[],
  account: Omit<NamedAccount, "label">
) => {
  const base = defaultLabel(account);
  const taken = new Set(
    accounts.filter(({ provider }) => provider === account.provider).map(accountLabel)
  );
  let label = base;

  for (let number = 2; taken.has(label); number += 1) {
    label = `${base} ${number}`;
  }

  return label;
};

/** Two accounts of an agent with one name could not be told apart when choosing one. */
export const isLabelTaken = (
  accounts: ProviderAccountRecord[],
  provider: AiProvider,
  label: string,
  ownId?: string
) =>
  accounts.some(
    (account) =>
      account.provider === provider &&
      account.id !== ownId &&
      accountLabel(account).toLowerCase() === label.toLowerCase()
  );

/** Returns null for a name that cannot be used. */
export const parseLabel = (value: unknown) => {
  const label = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

  return label && label.length <= maxAccountLabelLength && !/\p{C}/u.test(label)
    ? label
    : null;
};

export const toProviderAccount = (account: ProviderAccountRecord): ProviderAccount => ({
  id: account.id,
  detail: account.displayName,
  kind: accountKind(account),
  label: accountLabel(account),
  status: account.status
});

export type AgentAccess =
  | {
      account: ProviderAccountRecord | null;
      credential: AgentCredential | null;
      ok: true;
    }
  | { error: string; ok: false };

/**
 * Finds the account that an agent starts with. Without a choice, it is the first
 * connected one. Null means that Claude Code signs in by itself in the workspace.
 */
export const agentAccessFor = async (
  options: { authSecret: string; providerStore: ProviderAccountStore },
  userId: string,
  provider: AgentProvider,
  accountId: string | null | undefined
): Promise<AgentAccess> => {
  const name = agentNames[provider];
  const accounts = (await options.providerStore.listForUser(userId)).filter(
    (account) => account.provider === provider
  );
  const account =
    accountId === undefined
      ? accounts.find(({ status }) => status === "CONNECTED")
      : accounts.find(({ id }) => id === accountId);

  if (!account) {
    if (accountId) {
      return { error: `This ${name} account was removed. Choose another one.`, ok: false };
    }

    return provider === "CLAUDE"
      ? { account: null, credential: null, ok: true }
      : { error: `Add an account for ${name} under Accounts first.`, ok: false };
  }

  const label = accountLabel(account);

  if (account.status !== "CONNECTED") {
    return {
      error: `The ${name} account "${label}" is not connected. Connect it again under Accounts.`,
      ok: false
    };
  }

  if (accountKind(account) === "LOGIN") {
    return { account, credential: null, ok: true };
  }

  const credential = await agentCredentialFor(options, userId, account.id);

  return credential && credential !== "unreadable"
    ? { account, credential, ok: true }
    : {
        error: `The key of the ${name} account "${label}" cannot be read because AUTH_SECRET changed. Replace the key under Accounts.`,
        ok: false
      };
};
