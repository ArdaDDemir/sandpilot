import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiUrl } from "./api";

/** Forwards the session cookie. Returns null when the API answers with an error. */
export const apiGet = async <T>(path: string): Promise<T | null> => {
  const response = await fetch(`${apiUrl}${path}`, {
    cache: "no-store",
    headers: { cookie: (await cookies()).toString() }
  });

  if (response.status === 401) {
    redirect("/login");
  }

  return response.ok ? ((await response.json()) as T) : null;
};
