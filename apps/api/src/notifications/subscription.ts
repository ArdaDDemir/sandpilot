import type { PushSubscriptionRecord } from "./types.js";

const pushServiceHosts = new Set(["fcm.googleapis.com", "jmt17.google.com"]);
const pushServiceDomains = [
  ".push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com"
];

/**
 * The API sends requests to this address, so it accepts only the push services of
 * browsers. Otherwise an account could make it call hosts on the private network.
 */
export const isPushServiceEndpoint = (value: string) => {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return false;
  }

  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    (pushServiceHosts.has(url.hostname) ||
      pushServiceDomains.some((domain) => url.hostname.endsWith(domain)))
  );
};

const isKey = (value: unknown, bytes: number): value is string =>
  typeof value === "string" &&
  /^[\w-]+=*$/.test(value) &&
  Buffer.from(value, "base64url").length === bytes;

export const parsePushSubscription = (
  value: unknown
):
  | { ok: true; subscription: PushSubscriptionRecord }
  | { error: string; ok: false } => {
  const { endpoint, keys } = (value ?? {}) as {
    endpoint?: unknown;
    keys?: { auth?: unknown; p256dh?: unknown } | null;
  };

  if (
    typeof endpoint !== "string" ||
    endpoint.length > 2_000 ||
    !isKey(keys?.p256dh, 65) ||
    !isKey(keys?.auth, 16)
  ) {
    return { error: "Push subscription is invalid", ok: false };
  }

  return isPushServiceEndpoint(endpoint)
    ? {
        ok: true,
        subscription: { auth: keys.auth, endpoint, p256dh: keys.p256dh }
      }
    : { error: "The push service of this browser is not supported", ok: false };
};
