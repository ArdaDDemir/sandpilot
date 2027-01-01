import type { ProviderAccount, ProviderAccountResponse } from "@sandpilot/shared";
import { apiUrl, errorMessageFrom } from "../../api";

type Result<T> = { error: string } | { value: T };

const send = async <T>(
  method: "DELETE" | "POST" | "PUT",
  path: string,
  body?: object
): Promise<Result<T>> => {
  try {
    const response = await fetch(`${apiUrl}/providers/${path}`, {
      body: body ? JSON.stringify(body) : undefined,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      method
    });
    const payload: unknown = await response.json().catch(() => null);

    return response.ok
      ? { value: payload as T }
      : { error: errorMessageFrom(payload, "The account could not be changed.") };
  } catch {
    return { error: "The API did not respond. Check that it is running." };
  }
};

/** Adds, connects or renames an account, and returns it as it is now. */
export const saveAccount = async (
  method: "POST" | "PUT",
  path: string,
  body?: object
): Promise<Result<ProviderAccount>> => {
  const result = await send<ProviderAccountResponse>(method, path, body);

  return "error" in result ? result : { value: result.value.account };
};

export const removeAccount = (accountId: string) =>
  send<{ ok: true }>("DELETE", `accounts/${accountId}`);
