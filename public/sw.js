const CACHE_NAME = 'wanjing-helper-v1';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/ui/wireframe.css',
  '/ui/app.js',
  '/core/dataStore.js',
  '/core/disclosure.js',
  '/core/sessionStore.js',
  '/core/atlasGraph.js',
  '/data/app-data.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((resp) => {
        if (resp && resp.ok && (event.request.url.includes('/tts_pack/') || event.request.url.includes('/data/'))) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
        }
        return resp;
      });
    })
  );
});
