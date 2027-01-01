import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth-form";
import { EntryScreen } from "../entry-screen";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <EntryScreen title="Log in">
      <AuthForm mode="login" />
      <p>
        New install? <Link href="/register">Create the first account</Link>
      </p>
    </EntryScreen>
  );
}
