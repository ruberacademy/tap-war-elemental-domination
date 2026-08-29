const CACHE = 'tap-war-v5-2026-08-29';
const ASSETS = [
  './', './index.html', './style.css', './game.js', './manifest.webmanifest',
  './assets/icon-192.png', './assets/icon-512.png', './assets/icon-maskable-512.png', './assets/apple-touch-icon.png',
  './assets/element-emblems.png', './audio/neon-circuit.mp3', './audio/midnight-axle.mp3'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const freshFirst = event.request.mode === 'navigate' || ['script', 'style'].includes(event.request.destination);
  const network = () => fetch(event.request).then(response => {
    if (response.ok && new URL(event.request.url).origin === self.location.origin) {
      const clone = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, clone));
    }
    return response;
  });
  if (freshFirst) {
    event.respondWith(network().catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html'))));
  } else {
    event.respondWith(caches.match(event.request).then(cached => cached || network().catch(() => caches.match('./index.html'))));
  }
});
