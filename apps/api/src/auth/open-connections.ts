/** Connections that were allowed once and stay open, such as a terminal. */
const connections = new Map<string, Set<() => void>>();

/** Returns what to call when the connection ends by itself. */
export const trackConnection = (sessionId: string, close: () => void) => {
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

  connections.delete(sessionId);

  for (const close of ofSession) {
    close();
  }
};
