import { createHash, randomUUID } from "node:crypto";
import type {
  AgentActivity,
  AgentAnswerRequest,
  AgentInputResponse,
  AgentQuestion,
  RpcErrorCode,
  RpcResult
} from "@sandpilot/shared";
import {
  findAgentMenu,
  inputLineOf,
  isAgentWorking,
  type AgentMenu
} from "./agent-menu.js";
import type { AgentTerminal } from "./agent-terminal.js";

const escapeCharacter = String.fromCharCode(27);

// Terminals report when they get and lose the focus. Several browsers can show one agent, so
// this says nothing about the user, and it must not count as a key.
const focusReports = [`${escapeCharacter}[I`, `${escapeCharacter}[O`];

// Agents treat an Enter that follows the text at once as a line break.
const submitDelayMs = 150;
const reactionTimeoutMs = 1_500;
const startTimeoutMs = 15_000;
// An agent that starts draws its screen in several steps.
const settledMs = 300;
const submitAttempts = 3;
// Between two steps, a working agent does not always show how to interrupt it.
const quietMs = 1_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Text could otherwise end the paste early and press keys in the agent.
const isPrintable = (character: string) => {
  const code = character.charCodeAt(0);

  return character === "\n" || character === "\t" || (code > 31 && (code < 127 || code > 159));
};

const printableFrom = (text: string) =>
  Array.from(text.replace(/\r\n?/g, "\n")).filter(isPrintable).join("");

/**
 * Agents treat pasted text as one prompt, whatever line breaks it has. The space at the end
 * closes a list of files or commands, which would otherwise take the Enter.
 */
export const promptInputFor = (text: string) => {
  const prompt = `${printableFrom(text)} `;

  return prompt.includes("\n")
    ? `${escapeCharacter}[200~${prompt}${escapeCharacter}[201~`
    : prompt;
};

const failure = (code: RpcErrorCode, message: string) => ({ error: { code, message } });

const notSent = (message: string) => failure("AGENT_INPUT_NOT_SENT", message);

const noInput = notSent("The agent does not take messages now. Look at its terminal.");

const questionOpen = failure(
  "AGENT_QUESTION_OPEN",
  "The agent is asking a question. Answer it first."
);

/** Reads the state of an agent from its screen, and uses its keyboard. */
export const createAgentInput = ({
  redact,
  startTimeout = startTimeoutMs,
  terminal,
  write
}: {
  /** Removes credentials from what is shown to the user. */
  redact: (text: string) => string;
  startTimeout?: number;
  terminal: AgentTerminal;
  write: (data: string) => void;
}) => {
  // Ids of an earlier process must not match, because its session can continue.
  const processId = randomUUID().slice(0, 8);
  let inputs = 0;
  let last: Promise<unknown> = Promise.resolve();
  let wasWaiting = false;

  const press = (data: string) => {
    inputs += 1;
    write(data);
  };

  /** The agent needs a moment before its screen shows that it works. */
  const submit = (data: string) => {
    press(data);
    wasWaiting = false;
  };

  /** Two prompts at the same time would otherwise end up in one line. */
  const inOrder = <Result>(run: () => Promise<Result>) => {
    const result = last.then(run);
    last = result.catch(() => undefined);

    return result;
  };

  const readMenu = async () => findAgentMenu(await terminal.read());

  // Every input can lead to another question, also to one that looks the same.
  const idOf = ({ details, kind, options }: AgentMenu) => {
    const content = JSON.stringify([kind, details, options.map(({ label }) => label)]);

    return `${processId}-${inputs}-${createHash("sha256").update(content).digest("hex").slice(0, 12)}`;
  };

  const questionFrom = (menu: AgentMenu): AgentQuestion => ({
    complete: menu.complete,
    details: redact(menu.details),
    id: idOf(menu),
    ...(menu.needsTerminal ? { needsTerminal: true } : {}),
    options: menu.options.map(({ checked, description, label, text }) => ({
      checked,
      description,
      label: redact(label),
      text
    }))
  });

  /** Returns false when the question stays as it is. */
  const pressAndWait = async (data: string) => {
    const before = JSON.stringify(await readMenu());
    const end = Date.now() + reactionTimeoutMs;
    press(data);

    while (Date.now() < end) {
      await wait(40);

      if (JSON.stringify(await readMenu()) !== before) {
        return true;
      }
    }

    return false;
  };

  const moveTo = async (menu: AgentMenu, target: number) => {
    const [back, forward] = menu.kind === "row" ? ["D", "C"] : ["A", "B"];
    const labels = JSON.stringify(menu.options.map(({ label }) => label));
    let { selected } = menu;

    for (let step = 0; selected !== target; step += 1) {
      if (selected === null || step === menu.options.length) {
        return false;
      }

      await pressAndWait(`${escapeCharacter}[${selected < target ? forward : back}`);

      const next = await readMenu();

      if (JSON.stringify(next?.options.map(({ label }) => label)) !== labels) {
        return false;
      }

      selected = next?.selected ?? null;
    }

    return true;
  };

  const inputLine = async () => inputLineOf(await terminal.read());

  /** Returns false when the agent shows the same text in its input for a while. */
  const inputChanges = async (from: string | null) => {
    const end = Date.now() + reactionTimeoutMs;

    while (Date.now() < end) {
      if ((await inputLine()) !== from) {
        return true;
      }

      await wait(40);
    }

    return false;
  };

  /** While an agent starts, text gets lost or stays in its input. */
  const takesInput = async () => {
    const screen = await terminal.read();

    return (
      terminal.acceptsPaste() &&
      inputLineOf(screen) !== null &&
      (isAgentWorking(screen) || terminal.quietForMs() >= settledMs)
    );
  };

  return {
    /** Presses an answer, and checks that the agent reacted to it. */
    answer: ({
      option,
      questionId,
      text
    }: AgentAnswerRequest): Promise<RpcResult<AgentInputResponse>> =>
      inOrder(async () => {
        const menu = await readMenu();
        const chosen = menu?.options[option];

        if (!menu || !chosen || idOf(menu) !== questionId) {
          return failure(
            "AGENT_QUESTION_CHANGED",
            "This question is no longer open. Look at what the agent shows now."
          );
        }

        const ownAnswer = printableFrom(text ?? "").replace(/\s+/g, " ").trim();

        if (chosen.text && !ownAnswer) {
          return notSent("Write an answer first.");
        }

        if (chosen.key === null && !(await moveTo(menu, option))) {
          return notSent("This answer could not be chosen. Answer in the terminal.");
        }

        const keys = [chosen.key ?? "\r", ...(chosen.text ? [ownAnswer, "\r"] : [])];

        for (const key of keys.filter(Boolean)) {
          if (key === "\r" && chosen.text) {
            await wait(submitDelayMs);
          }

          if (!(await pressAndWait(key))) {
            return notSent("The agent did not react to the answer. Answer in the terminal.");
          }
        }

        if (chosen.key === "\t") {
          const next = await readMenu();
          const button = next?.options[option];

          // Tab can also only mark the button, instead of opening the next page.
          if (button?.label === chosen.label && next?.selected === option) {
            await pressAndWait("\r");
          }
        }

        return { status: "SENT" };
      }),
    prompt: (text: string): Promise<RpcResult<AgentInputResponse>> =>
      inOrder(async () => {
        const end = Date.now() + startTimeout;

        while (!(await readMenu()) && !(await takesInput()) && Date.now() < end) {
          await wait(50);
        }

        if (await readMenu()) {
          return questionOpen;
        }

        const before = await inputLine();

        if (before === null) {
          return noInput;
        }

        press(promptInputFor(text));

        if (!(await inputChanges(before))) {
          return noInput;
        }

        await wait(submitDelayMs);
        const typed = await inputLine();

        // A busy computer can make an agent take the first Enter for a line break.
        for (let attempt = 0; attempt < submitAttempts; attempt += 1) {
          // It would answer a question that came up in the meantime.
          if (await readMenu()) {
            return questionOpen;
          }

          submit("\r");

          if (await inputChanges(typed)) {
            return { status: "SENT" };
          }
        }

        return notSent("The message is still in the input of the agent. Look at its terminal.");
      }),
    async state(): Promise<{ activity: AgentActivity; question: AgentQuestion | null }> {
      const screen = await terminal.read();
      const menu = findAgentMenu(screen);

      if (menu) {
        wasWaiting = false;

        return { activity: "ASKING", question: questionFrom(menu) };
      }

      const isStarting = screen.lines.every((line) => !line.trim());
      const isBusy =
        isStarting ||
        isAgentWorking(screen) ||
        // Typing causes output as well, and does not mean that the agent works.
        (!wasWaiting && terminal.quietForMs() < quietMs);

      wasWaiting = !isBusy;

      return { activity: isBusy ? "WORKING" : "WAITING", question: null };
    },
    /** For keys that come from a terminal in a browser. */
    write(data: string) {
      if (!focusReports.includes(data)) {
        press(data);
      }
    }
  };
};
