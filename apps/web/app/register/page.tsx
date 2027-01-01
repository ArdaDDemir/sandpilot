import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth-form";
import { EntryScreen } from "../entry-screen";

export const metadata: Metadata = { title: "Create the first account" };

export default function RegisterPage() {
  return (
    <EntryScreen title="Create the first account">
      <p>This works once. After an account exists, registration is closed.</p>
      <AuthForm mode="register" />
      <p>
        Already set up? <Link href="/login">Log in</Link>
      </p>
    </EntryScreen>
  );
}
