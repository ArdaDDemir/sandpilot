/**
 * Runs in the workspace container, and prints what an agent recorded since the cursor.
 * Agents keep more than a conversation needs, so this leaves most of it out and cuts what
 * is long. The runner turns the rest into entries.
 */
export const chatScript = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const { codexHome, conversation, cursor, provider } = JSON.parse(process.argv[1]);

const maxRecords = 600;
const maxReadBytes = 8 * 1024 * 1024;
const maxPrintedLength = 2 * 1024 * 1024;
const maxTextLength = 20000;
const claudeHome = path.join(process.env.HOME, ".claude");

// Reading something else, such as a pipe, could take forever.
const isFile = (file) => Boolean(fs.statSync(file, { throwIfNoEntry: false })?.isFile());

const shorten = (value) => {
  if (typeof value === "string") {
    return value.length > maxTextLength ? value.slice(0, maxTextLength) + "…" : value;
  }

  if (Array.isArray(value)) return value.slice(0, 500).map(shorten);

  return value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shorten(item)]))
    : value;
};

const [, cursorKey, cursorPosition] = /^(.+):(\d+)$/.exec(cursor || "") || [];

/** Takes the newest records at first, and then all that follow. */
const choose = (items, isFirst, recordFrom) => {
  const records = [];
  let length = 0;
  let index = isFirst ? items.length - 1 : 0;

  for (; items[index] !== undefined; index += isFirst ? -1 : 1) {
    const record = shorten(recordFrom(items[index]));
    if (!record) continue;
    length += JSON.stringify(record).length;
    if (records.length > 0 && (records.length === maxRecords || length > maxPrintedLength)) break;
    records.push(record);
  }

  return { next: index, records: isFirst ? records.reverse() : records };
};

const readLines = (key, file, recordFrom) => {
  const { size } = fs.statSync(file);
  const isFirst = cursorKey !== key || Number(cursorPosition) > size;
  let start = isFirst ? Math.max(0, size - maxReadBytes) : Number(cursorPosition);
  const buffer = Buffer.alloc(Math.min(size - start, maxReadBytes));
  const handle = fs.openSync(file, "r");
  const isCut = isFirst && start > 0;
  let text;

  for (;;) {
    const bytes = fs.readSync(handle, buffer, 0, buffer.length, start);
    text = buffer.subarray(0, buffer.subarray(0, bytes).lastIndexOf(10) + 1);
    if (text.length > 0 || bytes < maxReadBytes) break;
    // Nothing of a line this long is shown, and the next one must not wait for it.
    start += bytes;
  }

  fs.closeSync(handle);

  if (isCut) {
    const firstLine = text.indexOf(10) + 1;
    start += firstLine;
    text = text.subarray(firstLine);
  }

  const lines = text.toString("utf8").split("\n").slice(0, -1);
  const { next, records } = choose(lines, isFirst, (line) => {
    try {
      return recordFrom(JSON.parse(line));
    } catch {
      return null;
    }
  });
  const read = isFirst ? lines : lines.slice(0, next);

  return {
    cursor: key + ":" + (start + read.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0)),
    records,
    reset: isFirst,
    truncated: isCut || (isFirst && next >= 0)
  };
};

const readClaude = () => {
  let current = conversation;

  // After /clear, the hook of Sandpilot has written down the new conversation.
  const next = path.join(claudeHome, "sandpilot", conversation);

  try {
    const id = isFile(next) && JSON.parse(fs.readFileSync(next, "utf8")).session_id;
    if (typeof id === "string" && /^[A-Za-z0-9-]+$/.test(id)) current = id;
  } catch {}

  const projects = path.join(claudeHome, "projects");
  const file = (fs.existsSync(projects) ? fs.readdirSync(projects) : [])
    .map((project) => path.join(projects, project, current + ".jsonl"))
    .find(isFile);

  return (
    file &&
    readLines(current, file, ({ content, isApiErrorMessage, isCompactSummary, isMeta, isSidechain, message, subtype, timestamp, toolUseResult, type, uuid }) =>
      isMeta || isSidechain || !["assistant", "system", "user"].includes(type)
        ? null
        : {
            content: message ? message.content : content,
            error: isApiErrorMessage,
            id: uuid,
            subtype: isCompactSummary ? "compact_boundary" : subtype,
            time: timestamp,
            toolResult: toolUseResult && {
              answers: toolUseResult.answers,
              patch: toolUseResult.structuredPatch
            },
            type
          }
    )
  );
};

const readCodex = () => {
  const sessions = path.join(codexHome, "sessions");
  const files = (fs.existsSync(sessions) ? fs.readdirSync(sessions, { recursive: true }) : [])
    .filter((name) => /rollout-.*\.jsonl$/.test(name))
    .map((name) => path.join(sessions, name))
    .filter(isFile)
    .map((file) => ({ changed: fs.statSync(file).mtimeMs, file }))
    .sort((left, right) => right.changed - left.changed);
  // An agent that Codex starts for a part of the work has a file of its own.
  const newest = files.find(({ file }) => {
    const start = Buffer.alloc(4096);
    const handle = fs.openSync(file, "r");
    fs.readSync(handle, start, 0, start.length, 0);
    fs.closeSync(handle);
    return !start.includes('"source":{"subagent"');
  });

  return (
    newest &&
    readLines(path.basename(newest.file, ".jsonl"), newest.file, ({ payload, timestamp, type }) =>
      type === "event_msg" &&
      ["item_completed", "task_complete", "turn_aborted"].includes(payload.type) &&
      !(payload.item && payload.item.type === "Reasoning")
        ? { ...payload, time: timestamp }
        : null
    )
  );
};

const readOpenCode = () => {
  const file = path.join(process.env.HOME, ".local/share/opencode/opencode.db");
  if (!isFile(file)) return null;

  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(file, { readOnly: true });
  const isFirst = cursorKey !== conversation;
  // A record can change within the millisecond of the last answer, so that one comes again.
  const since = isFirst ? 0 : Number(cursorPosition);
  const rows = database
    .prepare(
      "select m.id, m.type role, m.seq, -1 ordinal, m.time_created created, m.time_updated updated, m.data from session_message m where m.session_id = ?1 and m.time_updated >= ?2 " +
        "union all select m.id, m.type, m.seq, p.ordinal, p.time_created, p.time_updated, p.data from session_part p join session_message m on m.id = p.message_id where p.session_id = ?1 and m.type = 'assistant' and p.time_updated >= ?2 " +
        "order by 3, 4"
    )
    .all(conversation, since);
  const { next, records } = choose(rows, isFirst, ({ created, data, id, ordinal, role }) => {
    const record = JSON.parse(data);

    return ordinal < 0 && role === "assistant" && !record.error
      ? null
      : { ...record, id: ordinal < 0 ? id : id + "-" + ordinal, role, time: created };
  });
  const read = isFirst ? rows : rows.slice(0, next);

  return {
    cursor: conversation + ":" + read.reduce((latest, row) => Math.max(latest, row.updated), since),
    records,
    reset: isFirst,
    truncated: isFirst && next >= 0
  };
};

const read = { CLAUDE: readClaude, CODEX: readCodex, OPENCODE: readOpenCode }[provider];

process.stdout.write(
  JSON.stringify(read() || { cursor: null, records: [], reset: true, truncated: false })
);
`;
