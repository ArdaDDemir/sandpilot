import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth-form";
import { BrandMark } from "../brand";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <BrandMark />
        <h1>Log in to Sandpilot</h1>
        <AuthForm mode="login" />
        <p>
          New install? <Link href="/register">Create the first account</Link>
        </p>
      </section>
    </main>
  );
}
