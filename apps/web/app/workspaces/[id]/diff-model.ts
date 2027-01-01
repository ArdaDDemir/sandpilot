export type DiffLine = {
  kind: "added" | "context" | "hunk" | "meta" | "removed";
  /** In the new file, or in the old one for a removed line. Null outside hunks. */
  line: number | null;
  path: string | null;
  text: string;
};

export type DiffComment = {
  id: string;
  kind: DiffLine["kind"];
  line: number;
  path: string;
  /** The commented line, so that the agent finds it after the file changed. */
  source: string;
  text: string;
};

const hunkPattern = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

const escapes: Record<string, string> = { '"': '"', "\\": "\\", n: "\n", r: "\r", t: "\t" };

/** Git quotes a path that contains quotes, backslashes or control characters. */
const unquote = (value: string) =>
  value.startsWith('"') && value.endsWith('"')
    ? value
        .slice(1, -1)
        .replace(/\\(.)/g, (match, character: string) => escapes[character] ?? match)
    : value;

const pathFrom = (header: string) => {
  // Git ends the name with a tab when it contains a space.
  const value = unquote(header.slice(4).replace(/\t$/, ""));

  return value === "/dev/null" ? null : value.replace(/^[ab]\//, "");
};

/** Counts the lines of each hunk, because content can look like a header. */
export const parseDiff = (diff: string): DiffLine[] => {
  const result: DiffLine[] = [];
  let newLine = 0;
  let newLeft = 0;
  let oldLine = 0;
  let oldLeft = 0;
  let path: string | null = null;

  for (const text of diff.replace(/\n$/, "").split("\n")) {
    if (newLeft > 0 || oldLeft > 0) {
      const marker = text[0];

      if (marker === "+") {
        result.push({ kind: "added", line: newLine, path, text });
        newLine += 1;
        newLeft -= 1;
        continue;
      }

      if (marker === "-") {
        result.push({ kind: "removed", line: oldLine, path, text });
        oldLine += 1;
        oldLeft -= 1;
        continue;
      }

      if (marker !== "\\") {
        result.push({ kind: "context", line: newLine, path, text });
        newLine += 1;
        newLeft -= 1;
        oldLine += 1;
        oldLeft -= 1;
        continue;
      }
    }

    const hunk = hunkPattern.exec(text);

    if (hunk) {
      oldLine = Number(hunk[1]);
      oldLeft = Number(hunk[2] ?? 1);
      newLine = Number(hunk[3]);
      newLeft = Number(hunk[4] ?? 1);
      result.push({ kind: "hunk", line: null, path, text });
      continue;
    }

    if (text.startsWith("diff --git ")) {
      path = null;
    } else if (text.startsWith("--- ") || text.startsWith("+++ ")) {
      path = pathFrom(text) ?? path;
    }

    result.push({ kind: "meta", line: null, path, text });
  }

  return result;
};

/** The same line of the same file, also after the diff was loaded again. */
export const isCommentOn = (comment: DiffComment, line: DiffLine) =>
  comment.path === line.path &&
  comment.line === line.line &&
  (comment.kind === "removed") === (line.kind === "removed") &&
  comment.source === line.text.slice(1).trim();

const maxSourceLength = 200;

export const reviewPromptFor = (comments: DiffComment[]) =>
  [
    "Please address these review comments on the uncommitted changes:",
    ...comments.map((comment, index) => {
      const place = `${comment.path}:${comment.line}${comment.kind === "removed" ? " (removed line)" : ""}`;
      const source =
        comment.source.length > maxSourceLength
          ? `${comment.source.slice(0, maxSourceLength)}...`
          : comment.source;

      return [
        `${index + 1}. ${place}`,
        ...(source ? [`   > ${source}`] : []),
        ...comment.text
          .trim()
          .split("\n")
          .map((text) => `   ${text}`)
      ].join("\n");
    })
  ].join("\n\n");
