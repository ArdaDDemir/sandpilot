import assert from "node:assert/strict";
import test from "node:test";
import type { AgentProvider, ProviderCard, ProviderStatus } from "@sandpilot/shared";
import {
  accountLabelOf,
  accountOptions,
  firstReadyAgent,
  selectedAccount,
  workspaceSignIn
} from "./[id]/account-choice";

const card = (
  provider: AgentProvider,
  accounts: Array<[id: string, status: ProviderStatus]>
): ProviderCard => ({
  accounts: accounts.map(([id, status]) => ({
    detail: null,
    id,
    kind: "API_KEY",
    label: `Key ${id}`,
    status
  })),
  description: "",
  name: provider,
  provider
});

const providers = [
  card("CODEX", [["a", "ERROR"]]),
  card("CLAUDE", [
    ["b", "CONNECTED"],
    ["c", "CONNECTED"]
  ])
];

test("an account that was wanted is never replaced by another one", () => {
  assert.equal(selectedAccount(providers, "CLAUDE", "c"), "c");
  assert.equal(selectedAccount(providers, "CLAUDE", workspaceSignIn), workspaceSignIn);
  assert.equal(selectedAccount(providers, "CLAUDE", "removed"), null);
  assert.equal(selectedAccount(providers, "CLAUDE", null), "b");
});

test("only Claude Code works without an account", () => {
  assert.equal(selectedAccount([], "CLAUDE", null), workspaceSignIn);
  assert.equal(selectedAccount(providers, "CODEX", "a"), null);
  assert.equal(selectedAccount(providers, "OPENCODE", null), null);
  assert.deepEqual(accountOptions(providers, "CODEX"), [
    { disabled: true, label: "Key a (not connected)", value: "a" }
  ]);
});

test("the panel opens on an agent that is ready", () => {
  assert.equal(firstReadyAgent(["CODEX", "CLAUDE"], providers), "CLAUDE");
  assert.equal(firstReadyAgent(["CODEX", "CLAUDE"], []), "CODEX");
});

test("a removed account has no name", () => {
  assert.equal(accountLabelOf(providers, "CLAUDE", "b"), "Key b");
  assert.equal(accountLabelOf(providers, "CLAUDE", "gone"), null);
});
