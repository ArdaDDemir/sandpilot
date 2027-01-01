/** Finds the page and the one-time code in what `codex login --device-auth` prints. */
export const signInStepFrom = (lines: string[]) => {
  const text = lines.join("\n");
  const url = /https:\/\/(?:[a-z0-9-]+\.)*(?:openai|chatgpt)\.com\/[^\s"'<>]*/i.exec(text)?.[0];
  const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/.exec(text)?.[0];

  return url && code ? { code, url } : null;
};
