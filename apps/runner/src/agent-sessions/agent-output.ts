const escapeCharacter = String.fromCharCode(27);
const bellCharacter = String.fromCharCode(7);
// Matches credential values, not words such as "secret" that appear in ordinary code.
const credentialPatterns = [
  /("(?:access_token|refresh_token|id_token|token|OPENAI_API_KEY)"\s*:\s*")[^"]+/gi,
  /(\bbearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi,
  /(^|[^\w-])eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g,
  /(\b)(?:sk-[\w-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AIza[\w-]{30,})/g
];

const stripOscCodes = (value: string) => {
  let output = "";

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === escapeCharacter && value[index + 1] === "]") {
      index += 2;

      while (index < value.length) {
        if (value[index] === bellCharacter) {
          break;
        }

        if (value[index] === escapeCharacter && value[index + 1] === "\\") {
          index += 1;
          break;
        }

        index += 1;
      }

      continue;
    }

    output += value[index];
  }

  return output;
};

export const sanitizeAgentOutput = (data: string, apiKey?: string) => {
  const output = credentialPatterns.reduce(
    (current, pattern) => current.replace(pattern, "$1[redacted]"),
    stripOscCodes(data)
  );

  // Claude Code shows the last 20 characters when it asks whether to use a key.
  return apiKey
    ? output.replaceAll(apiKey, "[redacted]").replaceAll(apiKey.slice(-20), "[redacted]")
    : output;
};
