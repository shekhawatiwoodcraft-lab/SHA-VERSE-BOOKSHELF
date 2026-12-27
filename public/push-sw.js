/* SHA-VERSE: Bookshelf — Background & Closed-App Web Push Handler
 * Loaded by Workbox sw.js via importScripts("/push-sw.js").
 */

function sanitizeSwPath(raw) {
  if (typeof raw !== "string") return "/bookshelf";
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return "/bookshelf";
  }
  if (/^(?:javascript|data|vbscript|file):/i.test(trimmed)) return "/bookshelf";
  return trimmed;
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    const text = event.data ? event.data.text() : "";
    data = { title: "Sha-Verse: Bookshelf", body: text || "You have a new notification." };
  }

  const title = typeof data.title === "string" && data.title.trim() ? data.title.trim() : "Sha-Verse: Bookshelf";
  const body = typeof data.body === "string" ? data.body : "Tap to open Sha-Verse.";
  const actionUrl = sanitizeSwPath(data.actionUrl || (data.data && data.data.actionUrl));
  const tag = typeof data.tag === "string" && data.tag ? data.tag : data.notificationId || "shaverse-general";
  const icon = typeof data.icon === "string" && data.icon ? data.icon : "/icons/icon-192x192.png";
  const image = typeof data.image === "string" && data.image && !data.privacyHidden ? data.image : undefined;
  const badgeCount = typeof data.badgeCount === "number" ? data.badgeCount : undefined;
  const priority = data.priority || (data.data && data.data.priority) || "normal";

  const options = {
    body,
    icon,
    badge: "/icons/icon-96x96.png",
    tag,
    renotify: Boolean(data.renotify),
    requireInteraction: priority === "critical",
    silent: priority === "low",
    vibrate: priority === "low" ? undefined : priority === "critical" ? [200, 100, 200, 100, 200] : [120, 60, 120],
    timestamp: data.createdAt ? Date.parse(data.createdAt) || Date.now() : Date.now(),
    data: {
      actionUrl,
      notificationId: data.notificationId || null,
      category: data.category || "system",
    },
    ...(image ? { image } : {}),
  };

  const tasks = [self.registration.showNotification(title, options)];
  if (typeof badgeCount === "number" && self.navigator && "setAppBadge" in self.navigator) {
    tasks.push(
      badgeCount > 0
        ? self.navigator.setAppBadge(badgeCount).catch(() => {})
        : self.navigator.clearAppBadge().catch(() => {}),
    );
  }
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const actionUrl = sanitizeSwPath(event.notification.data && event.notification.data.actionUrl);
  const fullUrl = new URL(actionUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          client.focus();
          if ("navigate" in client) {
            return client.navigate(fullUrl).catch(() =>
              client.postMessage({ type: "PUSH_NAVIGATE", actionUrl, url: actionUrl }),
            );
          }
          client.postMessage({ type: "PUSH_NAVIGATE", actionUrl, url: actionUrl });
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(fullUrl);
      }
      return undefined;
    }),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        client.postMessage({ type: "PUSH_SUBSCRIPTION_CHANGED" });
      }
    }),
  );
});
