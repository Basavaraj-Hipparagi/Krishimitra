"use strict";

const CACHE_PREFIX = "krishimitra-shell-";
const CACHE_NAME = CACHE_PREFIX + "v26";
const HOME_PATHS = new Set(["/", "/index.html"]);
const STATIC_PATHS = new Set([
  "/style.css", "/farmer-services.css", "/pwa.css",
  "/data-i18n.js", "/regional-locales.js", "/data-schemes.js", "/farmer-services.js", "/script.js", "/pwa.js",
  "/manifest.json",
  "/icons/krishi-smart-192.png", "/icons/krishi-smart-512.png", "/icons/krishi-smart-maskable-512.png", "/icons/krishi-smart-apple-180.png"
]);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(["/", "/offline.html", ...STATIC_PATHS].map(path => new Request(path, { cache: "reload" })));
    await cache.add(new Request("/assets/hero-farm.jpg", { cache: "reload" })).catch(() => {});
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
  }
});

async function networkFirst(request, cacheKey, fallback) {
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response.ok && cacheKey && !response.redirected) {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(cacheKey, response.clone());
      } catch {
        // Serve the network response even when browser storage is full.
      }
    }
    return response;
  } catch {
    const cache = await caches.open(CACHE_NAME);
    return (cacheKey && await cache.match(cacheKey)) ||
      (fallback && await cache.match(fallback)) || Response.error();
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, HOME_PATHS.has(url.pathname) ? "/" : null, "/offline.html"));
  } else if (STATIC_PATHS.has(url.pathname) || url.pathname === "/assets/hero-farm.jpg") {
    event.respondWith(networkFirst(request, url.pathname));
  }
});
