import {
  maxAgentPromptLength,
  titleFromPrompt,
  validateAgentPrompt,
  validateGitBranchName,
  validateSessionTitle,
  type AgentAnswerRequest,
  type AgentProvider
} from "@sandpilot/shared";

type Parsed<Value> = { ok: true; value: Value } | { ok: false; error: string };

type AccountChoice = string | null | undefined;

export type SessionStart = {
  /** Undefined means any account that can be used, and null means none. */
  accountId: AccountChoice;
  /** Null for a session in the project folder. */
  branch: string | null;
  issueNumber: number | null;
  prompt: string | null;
  provider: AgentProvider;
  title: string | null;
};

const maxDatabaseInteger = 2_147_483_647;

const fieldsOf = (body: unknown) =>
  (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

const isMissing = (value: unknown) => value === undefined || value === null || value === "";

const isAccountChoice = (value: unknown): value is AccountChoice =>
  value === undefined || value === null || typeof value === "string";

export const parseSessionStart = (body: unknown): Parsed<SessionStart> => {
  const { accountId, issueNumber, provider, ...fields } = fieldsOf(body);

  if (provider !== "CODEX" && provider !== "CLAUDE" && provider !== "OPENCODE") {
    return { ok: false, error: "Provider must be CODEX, CLAUDE, or OPENCODE" };
  }

  if (!isAccountChoice(accountId)) {
    return { ok: false, error: "accountId must be a string or null" };
  }

  if (
    !isMissing(issueNumber) &&
    !(Number.isInteger(issueNumber) && Number(issueNumber) > 0 && Number(issueNumber) <= maxDatabaseInteger)
  ) {
    return { ok: false, error: "issueNumber must be the number of an issue" };
  }

  const branch = isMissing(fields.branch) ? null : validateGitBranchName(fields.branch);
  const prompt = isMissing(fields.prompt) ? null : validateAgentPrompt(fields.prompt);
  const title = isMissing(fields.title) ? null : validateSessionTitle(fields.title);

  if (branch && !branch.ok) {
    return branch;
  }

  if (prompt && !prompt.ok) {
    return prompt;
  }

  if (title && !title.ok) {
    return title;
  }

  return {
    ok: true,
    value: {
      accountId,
      branch: branch?.branch ?? null,
      issueNumber: isMissing(issueNumber) ? null : Number(issueNumber),
      prompt: prompt?.prompt ?? null,
      provider,
      title: title?.title ?? (prompt ? titleFromPrompt(prompt.prompt) : null)
    }
  };
};

export const parseSessionResume = (
  body: unknown
): Parsed<{ accountId: AccountChoice; prompt: string | null }> => {
  const { accountId, prompt } = fieldsOf(body);

  if (!isAccountChoice(accountId)) {
    return { ok: false, error: "accountId must be a string or null" };
  }

  const task = isMissing(prompt) ? null : validateAgentPrompt(prompt);

  return task && !task.ok
    ? task
    : { ok: true, value: { accountId, prompt: task?.prompt ?? null } };
};

export const parseAgentAnswer = (body: unknown): Parsed<AgentAnswerRequest> => {
  const { option, questionId, text } = fieldsOf(body);

  if (
    !Number.isInteger(option) ||
    Number(option) < 0 ||
    typeof questionId !== "string" ||
    !questionId
  ) {
    return { ok: false, error: "Choose one of the answers" };
  }

  if (!isMissing(text) && (typeof text !== "string" || text.length > maxAgentPromptLength)) {
    return { ok: false, error: "An answer can have up to 20,000 characters" };
  }

  return {
    ok: true,
    value: { option: Number(option), questionId, text: typeof text === "string" ? text : null }
  };
};
