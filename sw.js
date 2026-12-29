/**
 * EmberWatch Service Worker
 * Offline-first cache strategy: cache-all, serve-from-cache.
 * Zero external URLs. All assets are local.
 * Cache names are namespaced with the "emberwatch-" prefix; activation only
 * ever deletes caches belonging to EmberWatch itself, never other apps
 * hosted on the same origin.
 */

const CACHE_PREFIX = 'emberwatch-';
const CACHE_NAME = 'emberwatch-v8';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './engine/rothermel.js',
  './engine/cellular.js',
  './engine/plume.js',
  './engine/evacuate.js',
  './engine/scenarios.js',
  './engine/export.js',
  './engine/ml-model.js',
  './engine/map-labels.js',
];

// Install: pre-cache all assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Bypass the browser's HTTP cache: it can still hold files of the
      // previous version, which would then stay in the new cache for good
      return cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })));
    })
  );
  self.skipWaiting();
});

// Activate: clean up OLD EMBERWATCH caches only (never other apps' caches)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

// Fetch: cache-first (scoped to this app's cache only), fall back to network.
// The cache-write promise is passed to event.waitUntil() SYNCHRONOUSLY during
// dispatch (never inside a .then), so the SW is never terminated before a
// cache.put() completes. The promise resolves once the handler has finished
// any cache write or determined none is needed.
self.addEventListener('fetch', (event) => {
  let settleCacheWrite;
  const cacheWritePromise = new Promise((resolve) => { settleCacheWrite = resolve; });
  event.waitUntil(cacheWritePromise);

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) {
      settleCacheWrite();
      return cached;
    }
    try {
      const response = await fetch(event.request);
      // Cache successful same-origin responses.
      // Use URL parsing for the origin check: a string prefix match can be
      // fooled by a hostile domain that shares the origin as a substring.
      let isSameOrigin = false;
      try {
        isSameOrigin = new URL(event.request.url).origin === self.location.origin;
      } catch {
        isSameOrigin = false;
      }
      if (response.ok && isSameOrigin) {
        await cache.put(event.request, response.clone());
      }
      settleCacheWrite();
      return response;
    } catch {
      settleCacheWrite();
      // Offline fallback for navigation requests
      if (event.request.mode === 'navigate') {
        return cache.match('./index.html');
      }
      return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
    }
  })());
});
