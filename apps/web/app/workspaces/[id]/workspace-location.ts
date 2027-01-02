export const tabs = ["terminal", "agent", "files", "git", "preview", "network", "activity"] as const;
export type WorkspaceTab = (typeof tabs)[number];

/** Notifications link to a session, so its id is part of the address. */
export const hashFor = (tab: WorkspaceTab, sessionId: string | null | undefined) =>
  tab === "agent" && sessionId ? `#agent/${sessionId}` : `#${tab}`;

export const locationFrom = (hash: unknown) => {
  const [, name, id] = /^#([a-z]+)(?:\/([\w-]+))?$/.exec(String(hash)) ?? [];
  const tab = tabs.find((item) => item === name);

  return tab ? { sessionId: tab === "agent" && id ? id : null, tab } : null;
};
