"use client";

import { useState, type FormEvent } from "react";

type AuthFormMode = "login" | "register";

type AuthFormProps = {
  mode: AuthFormMode;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export function AuthForm({ mode }: AuthFormProps) {
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const form = new FormData(event.currentTarget);
    const payload =
      mode === "register"
        ? {
            email: String(form.get("email") ?? ""),
            password: String(form.get("password") ?? ""),
            name: String(form.get("name") ?? "")
          }
        : {
            email: String(form.get("email") ?? ""),
            password: String(form.get("password") ?? "")
          };

    try {
      const response = await fetch(`${apiUrl}/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify(payload),
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        }
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(body?.error ?? "Authentication failed");
        return;
      }

      window.location.assign("/dashboard");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      {mode === "register" ? (
        <label>
          Name
          <input autoComplete="name" name="name" type="text" />
        </label>
      ) : null}

      <label>
        Email
        <input
          autoComplete="email"
          name="email"
          required
          type="email"
        />
      </label>

      <label>
        Password
        <input
          autoComplete={mode === "register" ? "new-password" : "current-password"}
          minLength={8}
          name="password"
          required
          type="password"
        />
      </label>

      {error ? <p className="form-error">{error}</p> : null}

      <button disabled={isSubmitting} type="submit">
        {isSubmitting
          ? "Please wait"
          : mode === "register"
            ? "Create account"
            : "Log in"}
      </button>
    </form>
  );
}
