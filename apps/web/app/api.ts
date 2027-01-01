export const apiUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000"
).replace(/\/+$/, "");

export const apiSocketUrl = (path: string) =>
  `${apiUrl.replace(/^http/, "ws")}${path}`;

export type ApiResult<Value> =
  | { ok: true; value: Value }
  | {
      /** Set when the runner names the problem. */
      code: string | null;
      /** Ready to show to the user. */
      message: string;
      ok: false;
    };

const errorCodeFrom = (body: unknown) => {
  const error = (body as { error?: { code?: unknown } } | null)?.error;

  return typeof error?.code === "string" ? error.code : null;
};

/** Sends and reads JSON with the session of the user. */
export const callApi = async <Value>(
  path: string,
  fallback: string,
  { body, method = body ? "POST" : "GET" }: { body?: object; method?: string } = {}
): Promise<ApiResult<Value>> => {
  try {
    const response = await fetch(`${apiUrl}${path}`, {
      body: body ? JSON.stringify(body) : undefined,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      method
    });
    const payload: unknown = await response.json().catch(() => null);

    return response.ok
      ? { ok: true, value: payload as Value }
      : {
          code: errorCodeFrom(payload),
          message: errorMessageFrom(payload, fallback),
          ok: false
        };
  } catch {
    return { code: null, message: `${fallback}. The API did not respond.`, ok: false };
  }
};

export const errorMessageFrom = (body: unknown, fallback: string) => {
  if (!body || typeof body !== "object") {
    return fallback;
  }

  const error = (body as { error?: string | { message?: string } }).error;

  if (typeof error === "string") {
    return error;
  }

  return error?.message ?? fallback;
};
