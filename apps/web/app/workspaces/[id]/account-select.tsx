import Link from "next/link";
import { agentNames, type AgentProvider, type ProviderCard } from "@sandpilot/shared";
import { accountOptions } from "./account-choice";

/** Not an account id, and not the empty value of the sign-in inside a workspace. */
const unchosen = "unchosen";

type AccountSelectProps = {
  account: string | null;
  agent: AgentProvider;
  disabled: boolean;
  onChange: (account: string) => void;
  providers: ProviderCard[];
};

export function AccountSelect({
  account,
  agent,
  disabled,
  onChange,
  providers
}: AccountSelectProps) {
  const options = accountOptions(providers, agent);

  return options.length > 0 ? (
    <select
      aria-label="Account"
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      value={account ?? unchosen}
    >
      {account === null ? (
        <option disabled value={unchosen}>
          Choose an account
        </option>
      ) : null}
      {options.map((item) => (
        <option disabled={item.disabled} key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ) : (
    <p className="helper-text">
      {agentNames[agent]} has no account yet.{" "}
      <Link href="/settings/providers">Add an account</Link>
    </p>
  );
}

export const accountMissingMessage =
  "Choose an account first. One that is not connected needs a new sign-in or key under Accounts.";
