"use client";

import { useState, type FormEvent } from "react";
import { apiUrl, errorMessageFrom } from "./api";

type AuthFormMode = "login" | "register";

type AuthFormProps = {
  mode: AuthFormMode;
};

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
        setError(
          errorMessageFrom(await response.json().catch(() => null), "Authentication failed")
        );
        return;
      }

      window.location.assign("/dashboard");
    } catch {
      setError(`The API at ${apiUrl} did not respond. Check that it is running.`);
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

      {error ? <p className="form-error" role="alert">{error}</p> : null}

      <button disabled={isSubmitting} type="submit">
        {isSubmitting
          ? mode === "register"
            ? "Creating account..."
            : "Logging in..."
          : mode === "register"
            ? "Create account"
            : "Log in"}
      </button>
    </form>
  );
}
