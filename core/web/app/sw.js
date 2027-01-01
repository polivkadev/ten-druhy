// Service worker of the family web app: keeps the app's shell for offline starts and shows push notifications.
const SHELL = "td-app-v1";
const FILES = ["/app/", "/app/app.js", "/app/style.css", "/app/icon.svg", "/app/manifest.webmanifest"];

self.addEventListener("install", (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// the shell: network first (always the newest code), the cache when offline; the API is never cached
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !u.pathname.startsWith("/app/")) return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then((r) => r || caches.match("/app/"))));
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Ten druhý", { body: d.body || "", icon: "/app/icon.svg", badge: "/app/icon.svg", tag: d.tag, data: d.data || {} }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const tab = e.notification.data && e.notification.data.type === "answer" ? "chat" : "today";
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((cs) => {
    const c = cs.find((x) => x.url.includes("/app/"));
    if (c) { c.postMessage({ open: tab }); return c.focus(); }
    return self.clients.openWindow(`/app/#${tab}`);
  }));
});
