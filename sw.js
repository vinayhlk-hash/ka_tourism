const CACHE_NAME = 'explore-karnataka-v14';
const APP_SHELL = [
  './',
  './index.html',
'./planner.html','./trips.html','./privacy.html','./contact.html','./credits.html','./circuits.js',
'./trip-mysuru-coorg.html',
'./trip-hampi-badami-pattadakal.html',
'./trip-coastal-karnataka.html',
'./trip-malnad-chikkamagaluru-jog.html',
'./trip-bengaluru-nandi-lepakshi.html',
'./trip-mysuru-bandipur.html',
'./trip-hassan-heritage.html',
'./trip-bidar-kalaburagi.html',
  './data.js',
  './manifest.webmanifest',
  './icon.svg'
];
const CACHEABLE_EXTERNAL_HOSTS = new Set([
  'unpkg.com',
  'upload.wikimedia.org',
  'commons.wikimedia.org'
]);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request).then(async response => {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
          return response;
        }).catch(async () => (await caches.match(request)) || caches.match('./index.html'))
      );
      return;
    }
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(async response => {
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      }))
    );
    return;
  }

  // Cache only essential external libraries and destination photography.
  // Map tiles, embedded maps and other dynamic third-party requests stay online-only.
  if (url.protocol === 'https:' && CACHEABLE_EXTERNAL_HOSTS.has(url.hostname)) {
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(async response => {
        if (response.ok || response.type === 'opaque') {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      }))
    );
  }
});
