import { AuthForm } from "../auth-form";

export default function LoginPage() {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <p className="eyebrow">Sandpilot</p>
        <h1>Log in</h1>
        <AuthForm mode="login" />
        <p className="auth-switch">
          Account creation is available only during initial setup.
        </p>
      </section>
    </main>
  );
}
