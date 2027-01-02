import { defaultHostsEntry } from "@sandpilot/shared";

export type HostChoice = {
  includesDefaults: boolean;
  /** One host in each line. */
  text: string;
};

export const choiceFrom = (allowedHosts: string[]): HostChoice => ({
  includesDefaults: allowedHosts.includes(defaultHostsEntry),
  text: allowedHosts.filter((host) => host !== defaultHostsEntry).join("\n")
});

export const allowedHostsFrom = ({ includesDefaults, text }: HostChoice) => [
  ...(includesDefaults ? [defaultHostsEntry] : []),
  ...text.split(/[\s,]+/).filter((host) => host && host !== defaultHostsEntry)
];

/** An address without a name cannot be allowed. */
export const canBeAllowed = (host: string) => /[a-z]/i.test(host) && !host.includes(":");

/** Adds the host, unless the list has it. */
export const withHost = (choice: HostChoice, host: string): HostChoice =>
  allowedHostsFrom(choice).includes(host)
    ? choice
    : { ...choice, text: [choice.text.trim(), host].filter(Boolean).join("\n") };
