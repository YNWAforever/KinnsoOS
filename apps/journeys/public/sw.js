// Offline reading for a saved walk. It caches the walk document and the assets that document
// references, and serves the cached copy when the network is unavailable.
const cacheName = 'kinnso-walk-offline-v1';
const cacheable = pathname => /^(?:\/_next\/static\/|.*\.(?:css|js|woff2?|png|jpg|jpeg|webp|svg))$/i.test(pathname);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok && url.pathname.includes('/walks/')) {
          const copy = response.clone();
          event.waitUntil(caches.open(cacheName).then(cache => cache.put(request, copy)));
        }
        return response;
      } catch {
        const cached = await caches.match(request);
        if (cached) return cached;
        return new Response('離線時未能載入此頁面。可先在有網絡時儲存路線。', {
          status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'},
        });
      }
    })());
    return;
  }
  if (!cacheable(url.pathname)) return;
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(cacheName).then(cache => cache.put(request, copy)));
      }
      return response;
    } catch {
      return new Response('', {status: 503});
    }
  })());
});

self.addEventListener('message', event => {
  const data = event.data;
  if (!data || data.type !== 'warm' || !Array.isArray(data.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    for (const url of data.urls) {
      try {
        const response = await fetch(url, {cache: 'reload'});
        if (response.ok) await cache.put(url, response.clone());
      } catch { /* A single missing asset must not abort the rest of the copy. */ }
    }
    const clients = await self.clients.matchAll({includeUncontrolled: true});
    for (const client of clients) client.postMessage({type: 'warm-complete', urls: data.urls.length});
  })());
});
