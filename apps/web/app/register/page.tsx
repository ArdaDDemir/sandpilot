import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth-form";
import { BrandMark } from "../brand";

export const metadata: Metadata = { title: "Create the first account" };

export default function RegisterPage() {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <BrandMark />
        <h1>Create the first account</h1>
        <p>This works once. After an account exists, registration is closed.</p>
        <AuthForm mode="register" />
        <p>
          Already set up? <Link href="/login">Log in</Link>
        </p>
      </section>
    </main>
  );
}
