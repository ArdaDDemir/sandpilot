"use client";

import { BrandMark } from "./brand";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <BrandMark />
        <h1>Sandpilot can’t load this page</h1>
        <p>
          Check that the API service is running, then try again. The browser console
          and the service logs have the details.
        </p>
        <button onClick={reset} type="button">
          Try again
        </button>
      </section>
    </main>
  );
}
