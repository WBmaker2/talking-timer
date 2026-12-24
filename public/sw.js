/*
 * 말하는 교실 타이머 service worker.
 * Precaches the app shell (HTML, JS, CSS, manifest, icons) and uses a
 * network-first strategy with cache fallback so online visits get updates and
 * offline visits still run the whole app. Cross-origin requests are never
 * intercepted, and the page itself makes no runtime network calls.
 *
 * __BUILD_ID__ is replaced at build time by vite.config.ts so every deploy
 * gets its own cache name. Updates wait until the page sends SKIP_WAITING
 * (first installs activate automatically through the page's registration code).
 */
const BUILD_ID = "__BUILD_ID__";
const CACHE_PREFIX = "talking-timer-shell-";
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_ID}`;
const INDEX_URL = new URL("./index.html", self.location.href).href;

const PRECACHE_PATHS = [
  "./index.html",
  "./assets/app.js",
  "./assets/app.css",
  "./manifest.webmanifest",
  "./favicon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
];

const PRECACHE_URLS = PRECACHE_PATHS.map(
  (path) => new URL(path, self.location.href).href,
);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const scopePath = new URL("./", self.location.href).pathname;
  if (!url.pathname.startsWith(scopePath)) return;

  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    // Vite preview (and some static servers) add a Vary: Origin header, which
    // would otherwise make a cached shell response miss when the request's
    // Origin header differs. The shell is static and same-origin only.
    const cached = await cache.match(request, {
      ignoreSearch: true,
      ignoreVary: true,
    });
    if (cached) return cached;

    if (request.mode === "navigate") {
      const shell = await cache.match(INDEX_URL, { ignoreVary: true });
      if (shell) return shell;
    }

    return new Response("오프라인 상태라 이 파일을 불러올 수 없어요.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
