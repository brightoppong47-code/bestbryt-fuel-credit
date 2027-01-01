
// BESTBRYT Fuel service worker
const CACHE_PREFIX = `bbv-${new URL(self.registration.scope).pathname}-`;
const CACHE_NAME = `${CACHE_PREFIX}assets-v15-bbv-2027`;
const OFFLINE_URL = new URL("offline.html", self.registration.scope).href;

const PRECACHE_URLS = [
  OFFLINE_URL,
  "icon/icon-192.png",
  "icon/icon-512.png",
  "icon/icon-maskable-192.png",
  "icon/icon-maskable-512.png",
  "site.webmanifest",
  "brand/bbv-logo-2027.png",
].map(url => new URL(url, self.registration.scope).href);

// Install
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.allSettled(
        PRECACHE_URLS.map(url => cache.add(url))
      )
    )
  );
});

// Activate and remove outdated app caches
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(names =>
        Promise.all(
          names
            .filter(name =>
              name.startsWith(CACHE_PREFIX) &&
              name !== CACHE_NAME
            )
            .map(name => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Handle application updates
self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Cache only known public application assets
function isStaticAsset(url) {
  const scopePath = new URL(
    self.registration.scope
  ).pathname;

  if (!url.pathname.startsWith(scopePath)) {
    return false;
  }

  const relativePath = url.pathname.slice(
    scopePath.length
  );

  return (
    /^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(js|css|png|jpg|jpeg|webp|svg|woff2?|ttf)$/.test(relativePath) ||
    /^icon\/[^/]+\.(png|svg)$/.test(relativePath) ||
    relativePath === "brand/bbv-logo-2027.png" ||
    relativePath === "site.webmanifest" ||
    relativePath === "offline.html"
  );
}

// Convex API and authentication requests
function isConvexApi(url) {
  return (
    url.hostname === "convex.cloud" ||
    url.hostname.endsWith(".convex.cloud") ||
    url.hostname === "convex.site" ||
    url.hostname.endsWith(".convex.site")
  );
}

function isAuthRequest(url) {
  return (
    /(^|\/)(auth|oauth|api)(\/|$)/i.test(url.pathname) ||
    url.searchParams.has("code") ||
    url.searchParams.has("token") ||
    url.searchParams.has("access_token") ||
    url.searchParams.has("refresh_token")
  );
}

// Fetch strategy
self.addEventListener("fetch", event => {
  const request = event.request;

  if (request.method !== "GET") return;

  let url;

  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never cache external requests
  if (url.origin !== self.location.origin) return;

  // Never cache authentication or database requests
  if (isConvexApi(url)) return;
  if (isAuthRequest(url)) return;
  if (request.headers.has("Authorization")) return;

  // HTML navigation: network first
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() =>
        caches.open(CACHE_NAME)
          .then(cache => cache.match(OFFLINE_URL))
          .then(cached =>
            cached ?? new Response("Offline", {
              status: 503
            })
          )
      )
    );

    return;
  }

  // Only cache known public application assets
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        const cached = await cache.match(request);

        if (cached) return cached;

        const response = await fetch(request);

        if (
          response.ok &&
          !/no-store|private/i.test(
            response.headers.get("Cache-Control") || ""
          )
        ) {
          try {
            await cache.put(request, response.clone());
          } catch {
            // A cache failure must not stop the app.
          }
        }

        return response;
      })
    );
  }

  // All other requests use the normal network.
});

// Background synchronization
self.addEventListener("sync", event => {
  if (event.tag === "bbv-sync") {
    event.waitUntil(
      self.clients.matchAll({ type: "window" })
        .then(clients => {
          clients.forEach(client =>
            client.postMessage({
              type: "BBV_SYNC_NOW"
            })
          );
        })
    );
  }
});

// Push notifications
self.addEventListener("push", event => {
  const data = event.data?.json() ?? {};

  event.waitUntil(
    self.clients.matchAll({
      type: "window",
      includeUncontrolled: true
    }).then(list => {
      if (!list.some(client => client.focused)) {
        return self.registration.showNotification(
          data.title,
          data.options
        );
      }
    })
  );
});

// Notification click
self.addEventListener("notificationclick", event => {
  event.notification.close();

  event.waitUntil(
    self.clients.matchAll({
      type: "window"
    }).then(list => {
      for (const client of list) {
        if ("focus" in client) {
          return client.focus();
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(
          self.registration.scope
        );
      }
    })
  );
});
