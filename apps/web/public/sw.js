// Shows notifications. It does not cache anything: every page depends on the server.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const dashboardPath = (value) => {
  const url = new URL(typeof value === "string" ? value : "/", self.location.origin);

  return url.origin === self.location.origin ? url : new URL("/", self.location.origin);
};

// The address of a client does not follow tab changes, so the page has to answer.
const isWatching = (client, url) =>
  new Promise((resolve) => {
    if (!client.focused || new URL(client.url).pathname !== url.pathname) {
      resolve(false);
      return;
    }

    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => resolve(event.data === true);
    client.postMessage({ hash: url.hash, type: "watching" }, [channel.port2]);
    setTimeout(() => resolve(false), 500);
  });

// Safari revokes the permission when a push does not show a notification.
const mustShow = async () => {
  const subscription = await self.registration.pushManager.getSubscription();

  return Boolean(subscription?.endpoint.includes(".push.apple.com/"));
};

self.addEventListener("push", (event) => {
  const show = async () => {
    const message = event.data?.json() ?? {};
    const url = dashboardPath(message.url);
    const windows = await self.clients.matchAll({
      includeUncontrolled: true,
      type: "window"
    });
    const watching = await Promise.all(windows.map((client) => isWatching(client, url)));

    if (watching.includes(true) && !(await mustShow())) {
      return;
    }

    await self.registration.showNotification(message.title ?? "Sandpilot", {
      badge: "/icons/badge-96.png",
      body: message.body,
      data: { url: url.href },
      icon: "/icons/icon-192.png",
      renotify: true,
      tag: message.tag ?? "sandpilot"
    });
  };

  event.waitUntil(show());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const open = async () => {
    const url = dashboardPath(event.notification.data?.url);
    const windows = await self.clients.matchAll({
      includeUncontrolled: true,
      type: "window"
    });
    const samePage = windows.find((client) => new URL(client.url).pathname === url.pathname);

    if (samePage) {
      // A navigation would reload the page and lose what is typed there.
      samePage.postMessage({ hash: url.hash, type: "open" });
      await samePage.focus();
      return;
    }

    await self.clients.openWindow(url.href);
  };

  event.waitUntil(open());
});
