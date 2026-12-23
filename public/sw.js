// App shell cache: network first (so updates show at once), cache when offline. API calls are never cached.
const CACHE = "mandarin-live-v2";
const SHELL = [
  "/", "/index.html", "/styles.css", "/manifest.webmanifest",
  "/js/main.js", "/js/audio.js", "/js/pcm-worklet.js", "/js/engines.js", "/js/speakers.js", "/js/models.js", "/js/settings.js",
  "/js/store.js", "/js/auth.js", "/js/sheets.js", "/js/history.js", "/js/pinyin.js",
  "/icons/icon-192.png", "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match("/index.html"))),
  );
});
