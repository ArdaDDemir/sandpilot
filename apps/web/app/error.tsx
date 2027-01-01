"use client";

import { EntryScreen } from "./entry-screen";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <EntryScreen title="Sandpilot can’t load this page">
      <p>
        Check that the API service is running, then try again. The browser console and the
        service logs have the details.
      </p>
      <button onClick={reset} type="button">
        Try again
      </button>
    </EntryScreen>
  );
}
