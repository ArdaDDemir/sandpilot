import Link from "next/link";
import { AuthForm } from "../auth-form";

export default function RegisterPage() {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <p className="eyebrow">Sandpilot</p>
        <h1>Initial setup</h1>
        <p className="auth-description">
          This creates the first Sandpilot user only. After setup, public account
          creation is closed.
        </p>
        <AuthForm mode="register" />
        <p className="auth-switch">
          Already registered? <Link href="/login">Log in</Link>
        </p>
      </section>
    </main>
  );
}
