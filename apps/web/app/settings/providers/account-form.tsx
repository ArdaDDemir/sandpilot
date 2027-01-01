"use client";

import { useState, type FormEvent } from "react";
import {
  agentModelProviders,
  maxAccountLabelLength,
  type ProviderAccount,
  type ProviderAccountKind,
  type ProviderCard,
  type ProviderKind
} from "@sandpilot/shared";
import { Modal } from "../../modal";
import { saveAccount } from "./account-request";

type AccountFormProps = {
  /** An account to give a new key. Without one, the form adds an account. */
  account?: ProviderAccount;
  onClose: () => void;
  onSaved: (account: ProviderAccount) => void;
  provider: ProviderCard;
};

const keyFields: Record<ProviderKind, { help: string; label: string; placeholder?: string }> = {
  CLAUDE: {
    help: "Create a key in the Claude Console. Usage is billed to that key.",
    label: "Anthropic API key",
    placeholder: "sk-ant-api..."
  },
  CODEX: {
    help: "Create a key on the OpenAI platform. Usage is billed to that key, not to ChatGPT.",
    label: "OpenAI API key",
    placeholder: "sk-..."
  },
  GITHUB: {
    help: "Used to clone and push over HTTPS and to open pull requests. Create a fine-grained token limited to the repositories you need, with Contents and Pull requests set to read and write. The token stays outside your workspaces.",
    label: "Personal access token",
    placeholder: "github_pat_..."
  },
  OPENCODE: {
    help: "Sessions use only the provider you choose here. Usage is billed to this key.",
    label: "API key"
  }
};

const logins: Partial<Record<ProviderKind, { help: string; label: string }>> = {
  CLAUDE: {
    help: "Claude Code asks you to sign in the first time you use this account in a workspace. The login stays in that workspace, apart from your other accounts. Sandpilot does not store it.",
    label: "Claude subscription"
  },
  CODEX: {
    help: "You get a code to enter on the OpenAI sign-in page. The login stays on this server and is copied into a workspace when a session starts there.",
    label: "ChatGPT login"
  }
};

export function AccountForm({ account, onClose, onSaved, provider }: AccountFormProps) {
  const login = account ? undefined : logins[provider.provider];
  const [kind, setKind] = useState<ProviderAccountKind>(login ? "LOGIN" : "API_KEY");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const key = keyFields[provider.provider];
  const isGitHub = provider.provider === "GITHUB";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim() || undefined;
    setError(null);
    setPending(true);
    const result = await saveAccount(
      "POST",
      account ? `accounts/${account.id}/connect` : `${provider.provider.toLowerCase()}/accounts`,
      {
        kind,
        label: text("label"),
        modelProvider: text("model-provider"),
        token: text("token")
      }
    );
    setPending(false);

    if ("error" in result) {
      setError(result.error);
      return;
    }

    onSaved(result.value);
  };

  const title = account
    ? `Replace the key of ${account.label}`
    : isGitHub
      ? "Connect GitHub"
      : `Add an account for ${provider.name}`;

  return (
    <Modal onClose={onClose} title={title}>
      <form className="auth-form" onSubmit={submit}>
        {login ? (
          <fieldset className="choice">
            <legend>Sign in with</legend>
            {[
              { id: "LOGIN" as const, label: login.label },
              { id: "API_KEY" as const, label: key.label }
            ].map((item) => (
              <label key={item.id}>
                <input
                  checked={kind === item.id}
                  name="kind"
                  onChange={() => {
                    setKind(item.id);
                    setError(null);
                  }}
                  type="radio"
                  value={item.id}
                />
                {item.label}
              </label>
            ))}
          </fieldset>
        ) : null}

        {provider.provider === "OPENCODE" ? (
          <label>
            Model provider
            <select
              defaultValue={
                agentModelProviders.find(({ name }) => name === account?.detail)?.id
              }
              name="model-provider"
            >
              {agentModelProviders.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {kind === "API_KEY" ? (
          <label>
            {key.label}
            <input
              autoComplete="off"
              minLength={16}
              name="token"
              placeholder={key.placeholder}
              required
              type="password"
            />
          </label>
        ) : null}

        {account || isGitHub ? null : (
          <label>
            Name (optional)
            <input
              autoComplete="off"
              maxLength={maxAccountLabelLength}
              name="label"
              placeholder="Work"
              type="text"
            />
          </label>
        )}

        <p>{kind === "LOGIN" ? login?.help : key.help}</p>
        {kind === "API_KEY" && !isGitHub ? (
          <p>
            The key stays outside your workspaces. Code in a workspace can use it while a
            session runs, but cannot read it.
          </p>
        ) : null}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <button disabled={pending} type="submit">
          {pending
            ? kind === "LOGIN"
              ? "Adding..."
              : "Checking the key..."
            : account
              ? "Replace key"
              : isGitHub
                ? "Connect GitHub"
                : kind === "LOGIN" && provider.provider === "CODEX"
                  ? "Continue to sign-in"
                  : "Add account"}
        </button>
      </form>
    </Modal>
  );
}
