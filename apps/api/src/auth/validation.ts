const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AuthPayload = {
  email: string;
  password: string;
  name?: string | null;
};

export type ValidationResult =
  | {
      ok: true;
      value: AuthPayload;
    }
  | {
      ok: false;
      error: string;
    };

export const parseAuthPayload = (body: unknown): ValidationResult => {
  if (!body || typeof body !== "object") {
    return {
      ok: false,
      error: "Request body must be an object"
    };
  }

  const payload = body as Record<string, unknown>;
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const password = typeof payload.password === "string" ? payload.password : "";
  const name =
    typeof payload.name === "string" && payload.name.trim().length > 0
      ? payload.name.trim()
      : null;

  if (!emailPattern.test(email)) {
    return {
      ok: false,
      error: "Enter a valid email address"
    };
  }

  if (password.length < 8) {
    return {
      ok: false,
      error: "Password must be at least 8 characters"
    };
  }

  return {
    ok: true,
    value: {
      email,
      password,
      name
    }
  };
};
