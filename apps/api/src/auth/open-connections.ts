/** Connections that were allowed once and stay open, such as a terminal. */
const connections = new Map<string, Set<() => void>>();

/** A login can end between the check of its cookie and the start of the connection. */
const endedSessions = new Set<string>();

/**
 * Returns what to call when the connection ends by itself. Closes the connection at once
 * when the login has already ended.
 */
export const trackConnection = (sessionId: string, close: () => void) => {
  if (endedSessions.has(sessionId)) {
    close();
    return () => undefined;
  }

  const ofSession = connections.get(sessionId) ?? new Set();

  ofSession.add(close);
  connections.set(sessionId, ofSession);

  return () => {
    ofSession.delete(close);

    if (ofSession.size === 0 && connections.get(sessionId) === ofSession) {
      connections.delete(sessionId);
    }
  };
};

export const closeConnections = (sessionId: string) => {
  const ofSession = connections.get(sessionId) ?? [];

  endedSessions.add(sessionId);
  connections.delete(sessionId);

  for (const close of ofSession) {
    close();
  }
};
