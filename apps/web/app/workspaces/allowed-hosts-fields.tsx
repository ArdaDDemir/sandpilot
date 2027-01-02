import type { HostChoice } from "./allowed-hosts-model";

type AllowedHostsFieldsProps = {
  choice: HostChoice;
  onChange: (choice: HostChoice) => void;
};

export function AllowedHostsFields({ choice, onChange }: AllowedHostsFieldsProps) {
  return (
    <>
      <label className="checkbox-label">
        <input
          checked={choice.includesDefaults}
          onChange={(event) => onChange({ ...choice, includesDefaults: event.target.checked })}
          type="checkbox"
        />
        Claude Code, Codex, OpenCode, GitHub, npm, Yarn, PyPI and nodejs.org
      </label>
      <label>
        Other hosts, one in each line
        <textarea
          autoCapitalize="none"
          autoCorrect="off"
          onChange={(event) => onChange({ ...choice, text: event.target.value })}
          placeholder={"example.com\n*.example.org"}
          rows={4}
          spellCheck={false}
          value={choice.text}
        />
      </label>
    </>
  );
}
