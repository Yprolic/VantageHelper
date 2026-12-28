// Retire the previous cache-first worker at its original URL. Do not reload
// a running game, clear site storage, or touch caches owned by other apps.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      await caches.delete('wanjing-helper-v1');
      await self.registration.unregister();
    })(),
  );
});
