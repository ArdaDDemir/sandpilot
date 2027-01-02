import type { ProviderKind } from "@sandpilot/shared";

const paths = {
  accounts: "M7 4.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M10 8h7.5M14.5 8v3M3 16.5h14",
  activity: "M3 10h3l2.5-6 3.5 12 2.5-6H17",
  agent: "M4 4h12v9H9l-4 3.5V13H4zM7.5 7.5l2 1.5-2 1.5M11.5 10.5H13",
  dashboard: "M10 3.5a7.5 7.5 0 0 0-6.2 11.7h12.4A7.5 7.5 0 0 0 10 3.5M10 12l3-4",
  diagnostics: "M4 10.5 8 14.5 16 5.5",
  files: "M5 3h6l4 4v10H5zM11 3v4h4",
  git: "M6 7v6M6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4M6 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4M14 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M14 9c0 3-8 1.5-8 4",
  network:
    "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14M3 10h14M10 3c-5 4.5-5 9.5 0 14M10 3c5 4.5 5 9.5 0 14",
  plus: "M10 4v12M4 10h12",
  preview: "M3 4h14v12H3zM3 7.5h14",
  send: "M3.5 10 16.5 4l-4 12.5-3-5zM9.5 11.5l7-7.5",
  terminal: "M3 4h14v12H3zM6 8l2.5 2L6 12M10.5 12.5H14",
  workspaces: "M3 5.5h14v4H3zM3 11.5h14v4H3zM6 5.5v4M6 11.5v4"
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg aria-hidden="true" className="icon" viewBox="0 0 20 20">
      <path d={paths[name]} />
    </svg>
  );
}

const callSigns: Record<ProviderKind, string> = {
  CLAUDE: "CC",
  CODEX: "CX",
  GITHUB: "GH",
  OPENCODE: "OC"
};

/** Short names in a box, like the identifiers of radio beacons on a chart. */
export function CallSign({ provider }: { provider: ProviderKind }) {
  return (
    <span aria-hidden="true" className={`call-sign call-sign-${provider.toLowerCase()}`}>
      {callSigns[provider]}
    </span>
  );
}
