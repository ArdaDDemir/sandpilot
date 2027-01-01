"use client";

import { useState, type FormEvent } from "react";
import {
  maxAccountLabelLength,
  type ProviderAccount,
  type ProviderCard,
  type ProviderStatus
} from "@sandpilot/shared";
import { CallSign, Icon } from "../../icons";
import { Modal } from "../../modal";
import { AccountForm } from "./account-form";
import { removeAccount, saveAccount } from "./account-request";
import { CodexLogin } from "./codex-login";

type Dialog =
  | { account?: ProviderAccount; provider: ProviderCard; type: "key" }
  | { account: ProviderAccount; provider: ProviderCard; type: "login" | "remove" | "rename" };

const statusLabels: Record<ProviderStatus, string> = {
  CONNECTED: "Connected",
  CONNECTING: "Signing in",
  DISCONNECTED: "Not connected",
  ERROR: "Error"
};

const descriptionOf = ({ provider }: ProviderCard, account: ProviderAccount) => {
  if (provider === "GITHUB") {
    return "Personal access token";
  }

  if (account.kind === "API_KEY") {
    return account.detail ? `API key for ${account.detail}` : "API key";
  }

  return provider === "CLAUDE" ? "Signs in inside each workspace" : "Login of a ChatGPT plan";
};

const removalNotes = ({ provider }: ProviderCard, account: ProviderAccount) =>
  provider === "GITHUB"
    ? "Sandpilot deletes the token. Private repositories then need another one."
    : provider === "CLAUDE" && account.kind === "LOGIN"
      ? "Workspaces where you signed in keep that login until you delete them or sign out there."
      : account.kind === "LOGIN"
        ? "Sandpilot deletes the login from this server. Workspaces where a session used it keep a copy until you delete them."
        : "Sandpilot deletes the key. A session that runs now can use it until it stops.";

export function AccountsView({ initialProviders }: { initialProviders: ProviderCard[] }) {
  const [providers, setProviders] = useState(initialProviders);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const changeAccounts = (
    provider: ProviderCard,
    change: (accounts: ProviderAccount[]) => ProviderAccount[]
  ) =>
    setProviders((current) =>
      current.map((item) =>
        item.provider === provider.provider
          ? { ...item, accounts: change(item.accounts) }
          : item
      )
    );

  const putAccount = (provider: ProviderCard, account: ProviderAccount) =>
    changeAccounts(provider, (accounts) =>
      accounts.some(({ id }) => id === account.id)
        ? accounts.map((item) => (item.id === account.id ? account : item))
        : [...accounts, account]
    );

  const open = (next: Dialog | null) => {
    setError(null);
    setDialog(next);
  };

  /** A ChatGPT login continues in its own dialog, unless it is already finished. */
  const accountSaved = (provider: ProviderCard, account: ProviderAccount) => {
    putAccount(provider, account);
    open(account.status === "CONNECTING" ? { account, provider, type: "login" } : null);
  };

  const signInAgain = async (provider: ProviderCard, account: ProviderAccount) => {
    setError(null);
    setPending(true);
    const result = await saveAccount("POST", `accounts/${account.id}/connect`);
    setPending(false);

    if ("error" in result) {
      setError(result.error);
      return;
    }

    accountSaved(provider, result.value);
  };

  const rename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!dialog?.account) {
      return;
    }

    const label = String(new FormData(event.currentTarget).get("label") ?? "");
    setPending(true);
    const result = await saveAccount("PUT", `accounts/${dialog.account.id}`, { label });
    setPending(false);

    if ("error" in result) {
      setError(result.error);
      return;
    }

    putAccount(dialog.provider, result.value);
    open(null);
  };

  const remove = async ({ account, provider }: { account: ProviderAccount; provider: ProviderCard }) => {
    setPending(true);
    const result = await removeAccount(account.id);
    setPending(false);

    if ("error" in result) {
      setError(result.error);
      return;
    }

    changeAccounts(provider, (accounts) => accounts.filter(({ id }) => id !== account.id));
    open(null);
  };

  const errorText = error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null;

  return (
    <>
      {dialog ? null : errorText}

      {providers.map((provider) => {
        const isGitHub = provider.provider === "GITHUB";

        return (
          <section
            aria-labelledby={`accounts-${provider.provider}`}
            className="account-group"
            key={provider.provider}
          >
            <header>
              <CallSign provider={provider.provider} />
              <div>
                <h2 id={`accounts-${provider.provider}`}>{provider.name}</h2>
                <p>{provider.description}</p>
              </div>
              {isGitHub && provider.accounts.length > 0 ? null : (
                <button
                  className="secondary-button"
                  onClick={() => open({ provider, type: "key" })}
                  type="button"
                >
                  <Icon name="plus" />
                  {isGitHub ? "Connect" : "Add account"}
                </button>
              )}
            </header>

            {provider.accounts.length > 0 ? (
              <ul>
                {provider.accounts.map((account) => (
                  <li key={account.id}>
                    <div>
                      <strong>{account.label}</strong>
                      <p>{descriptionOf(provider, account)}</p>
                    </div>
                    <span className={`status status-${account.status.toLowerCase()}`}>
                      {statusLabels[account.status]}
                    </span>
                    <div className="row-actions">
                      {account.status === "CONNECTING" ? (
                        <button
                          className="tiny-button"
                          onClick={() => open({ account, provider, type: "login" })}
                          type="button"
                        >
                          Show sign-in
                        </button>
                      ) : account.kind === "API_KEY" ? (
                        <button
                          className="tiny-button"
                          onClick={() => open({ account, provider, type: "key" })}
                          type="button"
                        >
                          {isGitHub ? "Replace token" : "Replace key"}
                        </button>
                      ) : provider.provider === "CODEX" ? (
                        <button
                          className="tiny-button"
                          disabled={pending}
                          onClick={() => void signInAgain(provider, account)}
                          type="button"
                        >
                          Sign in again
                        </button>
                      ) : null}
                      {isGitHub ? null : (
                        <button
                          aria-label={`Rename ${account.label}`}
                          className="tiny-button"
                          onClick={() => open({ account, provider, type: "rename" })}
                          type="button"
                        >
                          Rename
                        </button>
                      )}
                      <button
                        aria-label={`Remove ${account.label}`}
                        className="tiny-button danger-button"
                        onClick={() => open({ account, provider, type: "remove" })}
                        type="button"
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        );
      })}

      {dialog?.type === "key" ? (
        <AccountForm
          account={dialog.account}
          onClose={() => open(null)}
          onSaved={(account) => accountSaved(dialog.provider, account)}
          provider={dialog.provider}
        />
      ) : null}

      {dialog?.type === "login" ? (
        <CodexLogin
          accountId={dialog.account.id}
          label={dialog.account.label}
          onClose={() => open(null)}
          onStatus={(status) => putAccount(dialog.provider, { ...dialog.account, status })}
        />
      ) : null}

      {dialog?.type === "rename" ? (
        <Modal onClose={() => open(null)} title={`Rename ${dialog.account.label}`}>
          <form className="auth-form" onSubmit={rename}>
            <label>
              Name
              <input
                autoComplete="off"
                defaultValue={dialog.account.label}
                maxLength={maxAccountLabelLength}
                name="label"
                required
                type="text"
              />
            </label>
            {errorText}
            <button disabled={pending} type="submit">
              Save name
            </button>
          </form>
        </Modal>
      ) : null}

      {dialog?.type === "remove" ? (
        <Modal onClose={() => open(null)} title={`Remove ${dialog.account.label}?`}>
          <p>{removalNotes(dialog.provider, dialog.account)}</p>
          {errorText}
          <div className="page-actions">
            <button
              className="danger-button"
              disabled={pending}
              onClick={() => void remove(dialog)}
              type="button"
            >
              {pending ? "Removing..." : "Remove account"}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
