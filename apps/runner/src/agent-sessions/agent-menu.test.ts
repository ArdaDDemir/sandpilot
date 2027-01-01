import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findAgentMenu,
  isAgentWorking,
  type AgentMenu,
  type AgentScreen
} from "./agent-menu.js";

// Screens of Claude Code 2.1.358, Codex 0.180.0 and OpenCode 2.7.0, with 100 columns.
const rule = "─".repeat(100);
const innerRule = "╌".repeat(100);

const menuOf = (screen: string, colors: Partial<AgentScreen> = {}) =>
  findAgentMenu({
    backgroundAt: () => 0,
    columns: 100,
    lines: screen.split("\n"),
    weakEndAt: () => -1,
    ...colors
  });

const labelsOf = (menu: AgentMenu | null) => menu?.options.map(({ label }) => label);

test("a permission request of Claude Code starts at its rule", () => {
  const menu = menuOf(`
● Update(/workspace/app.js)
  ⎿  Added 1 line, removed 1 line

${rule}
 Bash command
 Check the version

${innerRule}
 node --version && touch made.txt
${innerRule}

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and always allow access to /workspace/.sandpilot/worktrees/fix-a from this project
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No

 tab to amend · esc to cancel
`);

  assert.equal(
    menu?.details,
    "Bash command\nCheck the version\n\nnode --version && touch made.txt\n\nDo you want to proceed?"
  );
  assert.equal(menu?.complete, true);
  assert.equal(menu?.selected, 0);
  assert.deepEqual(menu?.options[3], { key: "4", label: "No" });
  assert.equal(
    menu?.options[1]?.label,
    "Yes, and always allow access to /workspace/.sandpilot/worktrees/fix-a from this project"
  );
});

test("a long label continues on the next line, without its keyboard shortcut", () => {
  const menu = menuOf(`
${rule}
 Edit file
 app.js

 Do you want to make this edit to app.js?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this
      session (shift+tab)
   3. No

 esc to cancel · tab to amend
`);

  assert.deepEqual(labelsOf(menu), [
    "Yes",
    "Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session",
    "No"
  ]);
});

test("a question without its beginning is marked", () => {
  const menu = menuOf(` │ echo line 43 > made-43.txt
 │ echo line 44 > made-44.txt
${innerRule}

 Do you want to proceed?
 ❯ 1. Yes
   2. No
 ↑ 30 more lines
 tab to amend · esc to cancel`);

  assert.equal(menu?.complete, false);
  assert.match(menu?.details ?? "", /^echo line 43 > made-43\.txt\necho line 44/);
  assert.deepEqual(labelsOf(menu), ["Yes", "No"]);
});

test("questions of Claude Code have descriptions, checkboxes and own answers", () => {
  const single = menuOf(`
${rule}
  Ask · Unit

  Which unit do you want?
  ❯ 1. Minutes
       Show minutes
    2. Hours
       Show hours
    3. Type something else

  ↑/↓ to navigate · enter to select · esc to cancel
`);

  assert.deepEqual(single?.options, [
    { description: "Show minutes", key: "1", label: "Minutes" },
    { description: "Show hours", key: "2", label: "Hours" },
    { key: "3", label: "Type something else", text: true }
  ]);

  const several = menuOf(`
${rule}
  Ask  Checks   Unit   Submit

  Which checks do you want?
  ❯ 1. [✔] Lint
           Run the linter
    2. [ ] Tests
           Run the tests
    3. [ ] Type something else
       Next

  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel
`);

  assert.deepEqual(several?.options, [
    { checked: true, description: "Run the linter", key: "1", label: "Lint" },
    { checked: false, description: "Run the tests", key: "2", label: "Tests" },
    { key: "\t", label: "Next" }
  ]);
});

test("a single question with checkboxes ends with a button", () => {
  const page = (marker: string, button: string) =>
    menuOf(`
${rule}
  Ask · Checks

  Which checks should run?
  ${marker} 1. [ ] Lint
           Look for mistakes in the code
    2. [✔] Tests
           Run every test
    3. [ ] Type something else
  ${button}

  ↑/↓ to navigate · enter to confirm · esc to cancel
`);
  const before = page("❯", "     Submit");
  const after = page(" ", "❯    Submit");

  assert.deepEqual(labelsOf(before), ["Lint", "Tests", "Submit"]);
  assert.deepEqual([before?.selected, before?.options[2]?.key], [0, "\t"]);
  // Tab has only marked the button, and Enter presses it.
  assert.deepEqual(labelsOf(after), ["Lint", "Tests", "Submit"]);
  assert.deepEqual([after?.selected, after?.options[2]?.key], [2, "\r"]);
});

test("the first pages of Claude Code need arrow keys or only Enter", () => {
  const theme = menuOf(`
       █████████      *
.......█ █   █ █..........................................

 Let's get started.

 ❯ ✔ Auto (match terminal)
     Dark mode
     Light mode

 ${innerRule}
  1  function greet() {
  2 -  console.log("Hello, World!");
 ${innerRule}

 ↑/↓ to navigate · enter to continue · ctrl+t to disable highlighting
`);

  assert.equal(theme?.kind, "list");
  assert.equal(theme?.details, "Let's get started.");
  assert.deepEqual(labelsOf(theme), ["Auto (match terminal)", "Dark mode", "Light mode"]);

  const notes = menuOf(`
 Security notes:

 1. Claude can make mistakes.
    You're responsible for Claude's actions.

 2. Only use it with code you trust

 Press Enter to continue
`);

  assert.deepEqual(notes?.options, [{ key: "\r", label: "Continue" }]);

  const trust = menuOf(`
${rule}
 Trust this repository?

 /workspace

 ❯ No, exit
   Yes, I trust this repository

 enter to confirm · esc to cancel
`);

  assert.equal(trust?.selected, 0);
  assert.deepEqual(trust?.options[1], { key: null, label: "Yes, I trust this repository" });
});

test("an approval of Codex starts after its last message", () => {
  const menu = menuOf(`› Show minutes

• Explored
  └ List ls -la

• Running touch /etc/probe


  Would you like to run the following command?

  Reason: Do you want to create a file outside the project?

  $ touch /etc/probe


› 1. Yes, proceed (y)
  2. Yes, and don't ask again for commands that start with \`touch /etc/probe\` (p)
  3. No, and tell Codex what to do differently (esc)

  Press enter to confirm or esc to cancel`);

  assert.match(menu?.details ?? "", /^Would you like to run the following command\?\n\nReason:/);
  assert.deepEqual(labelsOf(menu), [
    "Yes, proceed",
    "Yes, and don't ask again for commands that start with `touch /etc/probe`",
    "No, and tell Codex what to do differently"
  ]);
});

test("OpenCode marks a permission only with a colour", () => {
  const screen = `
› Show minutes

  △ Permission required                                                              █
                                                                                     █
   # Shell command                                                                   █

  $ ls -la

   Allow once   Always allow   Reject         ⇆ select  enter confirm  esc reject`;
  const menu = menuOf(screen, {
    backgroundAt: (_line, column) => (column > 14 && column < 28 ? 237 : 234)
  });

  assert.equal(menu?.kind, "row");
  assert.equal(menu?.selected, 1);
  assert.equal(menu?.details, "Permission required\n\n # Shell command\n\n$ ls -la");
  assert.deepEqual(labelsOf(menu), ["Allow once", "Always allow", "Reject"]);
  // Without a colour that stands out, pressing Enter could choose anything.
  assert.equal(menuOf(screen)?.selected, null);
});

test("a question of OpenCode takes a number, and then an answer in own words", () => {
  const screen = `
  ◆ Questions

  Which unit do you want?

  1. Minutes Show minutes
  2. Hours Show hours
  3. Type your own answer

  ↑↓ select   enter choose   tab next   esc dismiss`;
  const menu = menuOf(screen, {
    weakEndAt: (line) => (screen.split("\n")[line] ?? "").indexOf("Show")
  });

  assert.equal(menu?.details, "Questions\n\nWhich unit do you want?");
  assert.deepEqual(menu?.options, [
    { description: "Show minutes", key: "1", label: "Minutes" },
    { description: "Show hours", key: "2", label: "Hours" },
    { key: "3", label: "Type your own answer", text: true }
  ]);
  assert.deepEqual(
    menuOf(`
  ◆ Questions

  Which unit do you want?

  Type your answer

  enter save   esc dismiss`)?.options,
    [{ key: "", label: "Your answer", text: true }]
  );
});

test("the pages of OpenCode for several answers have buttons", () => {
  const screen = `
  ◆ Questions 1/1

  Which checks should run? (select all that apply)

  1. [x] Lint Look for mistakes
  2. [ ] Tests Run every test
  3. Type your own answer

  ↑↓ select   enter choose   tab next   esc dismiss`;
  const several = menuOf(screen, {
    weakEndAt: (line) => (screen.split("\n")[line] ?? "").search(/Look|Run/)
  });

  assert.deepEqual(several?.options, [
    { checked: true, description: "Look for mistakes", key: "1", label: "Lint" },
    { checked: false, description: "Run every test", key: "2", label: "Tests" },
    { key: "3", label: "Type your own answer", text: true },
    { key: "\t", label: "Next" }
  ]);

  const review = menuOf(`
  ◆ Questions Review

  Checks: Lint

  enter submit   esc dismiss`);

  assert.equal(review?.details, "Questions Review\n\nChecks: Lint");
  assert.deepEqual(review?.options, [{ key: "\r", label: "Submit" }]);
});

test("commands of the agents open lists, and pages for the terminal", () => {
  const models = menuOf(`❯ /model
${rule}
  Select model
  Your pick is the default for new sessions. For other models, use --model.

  ❯ 1. Default (recommended) ✔  Use the default model (currently Opus 5.6)
    2. Opus                     Opus 5.6 · For complex work and everyday tasks
    3. Haiku                    Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok
                                ($0.50/$2.50 for prompts over 100k)

  ◐ Medium effort (default) ←/→ to adjust

  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel`);

  assert.match(models?.details ?? "", /^Select model\nYour pick/);
  assert.deepEqual(models?.options.slice(1), [
    {
      description: "Opus 5.6 · For complex work and everyday tasks",
      key: "2",
      label: "Opus"
    },
    {
      description:
        "Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok ($0.50/$2.50 for prompts over 100k)",
      key: "3",
      label: "Haiku"
    }
  ]);

  const permissions = menuOf(`  >_ OpenAI Codex (v0.180.0)
     /workspace

  Tip: Try the new model.

  Update Model Permissions

› 1. Ask for approval  Read and edit files in the workspace, and run commands, with approval
                       for everything else
  2. Full Access       Use with caution

  enter select · esc back`);

  assert.equal(permissions?.details, "Update Model Permissions");
  assert.deepEqual(permissions?.options, [
    {
      description:
        "Read and edit files in the workspace, and run commands, with approval for everything else",
      key: "1",
      label: "Ask for approval"
    },
    { description: "Use with caution", key: "2", label: "Full Access" }
  ]);

  for (const page of [
    `
${rule}
  Effort

      Faster                             Smarter
      ──────────▲───────────────────────────────
      low     medium     high     xhigh      max

  ←/→ to adjust · s to use this session only · enter to save · esc to cancel`,
    `
${rule}
  Settings  Status   Config   Usage   Stats

  Model:  Default (claude-opus-5-6)

  ←/→ to switch · esc to close`
  ]) {
    assert.deepEqual(menuOf(page)?.options, [{ key: "\u001b", label: "Close" }]);
    assert.equal(menuOf(page)?.needsTerminal, true);
  }

  // A message would press the keys of this page.
  const opened = menuOf(`• Done
  Worked for 1s

  🔒   This conversation is open in another app    r to retry
      Close it there and press R to continue here.
   r retry   f fork   ←/esc command center   ^c/q exit`);
  assert.equal(opened?.needsTerminal, true);
  assert.deepEqual(opened?.options, []);
  assert.match(opened?.details ?? "", /^🔒/u);
});

test("signing in is left to the terminal", () => {
  const pages = [
    `
 Select login method:

 ❯ 1. Claude account with subscription · Individual, Team, or Enterprise
   2. Anthropic Console account · API usage billing
   3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI
`,
    `
 Browser didn't open? Use the URL below to sign in (c to copy)

https://claude.ai/oauth/authorize?code=true&client_id=sample

 Paste code here if prompted
 >

 esc to go back
`
  ];

  for (const page of pages) {
    assert.equal(menuOf(page)?.details, "Claude Code asks you to sign in.");
    assert.deepEqual(menuOf(page)?.options, []);
  }

  // An agent can write the same words.
  assert.equal(menuOf(`● Select login method: done\n\n${rule}\n❯\n${rule}\n  ? for shortcuts`), null);
});

test("other screens are not questions", () => {
  for (const screen of [
    "",
    // Codex waits for a task, and its last message has a list and talks about keys.
    `• Two ways:
  1. Press enter to continue
  2. Press esc to cancel

› Ask Codex to do anything

  GPT-6.3 Astra default · /workspace`,
    `● Done. Choose one:
  1. Yes
  2. No
${rule}
❯
${rule}
  ? for shortcuts`,
    `• Working (12s • esc to interrupt)

› Ask Codex to do anything

  GPT-6.3 Astra default · /workspace`,
    `› Show minutes

  Waiting for startup · esc cancel`
  ]) {
    assert.equal(menuOf(screen), null, screen);
  }
});

test("working agents show how to interrupt them", () => {
  const isWorking = (screen: string) => isAgentWorking({ lines: screen.split("\n") });

  assert.equal(isWorking("✻ Cooking… (3s · esc to interrupt)\n\n❯\n\n  ? for shortcuts"), true);
  assert.equal(isWorking("• Working (12s • esc to interrupt)\n\n› \n\n  GPT-6.3"), true);
  assert.equal(isWorking("┃ \n\n  ⬝⬝■■  esc interrupt    ctrl+p menu"), true);
  assert.equal(isWorking("✻ Sautéed for 1s\n\n❯\n\n  ? for shortcuts"), false);
});
