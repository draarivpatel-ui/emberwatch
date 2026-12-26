/**
 * EmberWatch Service Worker
 * Offline-first cache strategy: cache-all, serve-from-cache.
 * Zero external URLs. All assets are local.
 * Cache names are namespaced with the "emberwatch-" prefix; activation only
 * ever deletes caches belonging to EmberWatch itself, never other apps
 * hosted on the same origin.
 */

const CACHE_PREFIX = 'emberwatch-';
const CACHE_NAME = 'emberwatch-v5';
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
];

// Install: pre-cache all assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS);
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

// Fetch: cache-first (scoped to this app's cache only), fall back to network
self.addEventListener('fetch', (event) => {
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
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
            const clone = response.clone();
            cache.put(event.request, clone);
          }
          return response;
        }).catch(() => {
          // Offline fallback for navigation requests
          if (event.request.mode === 'navigate') {
            return cache.match('./index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
        });
      });
    })
  );
});
