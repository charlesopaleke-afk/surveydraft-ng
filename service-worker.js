const CACHE_NAME = 'surveydraft-ng-v2';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './app-icon.svg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

async function precacheApplicationShell() {
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(APP_SHELL);

  // Vite-generated entry files are hashed. Discover them from the built
  // index.html so the first offline launch has its JS/CSS assets available.
  const response = await fetch('./index.html', { cache: 'reload' });
  if (!response.ok) return;
  const html = await response.text();
  const assetReferences = [...html.matchAll(/(?:src|href)=["']([^"']+[.](?:js|css))(?:[?][^"']*)?["']/gi)]
    .map(match => new URL(match[1], self.registration.scope))
    .filter(url => url.origin === self.location.origin);

  await Promise.all(assetReferences.map(async url => {
    try {
      const assetResponse = await fetch(url.toString());
      if (assetResponse.ok) await cache.put(url.toString(), assetResponse);
    } catch (error) {
      console.warn('Could not precache asset:', url.pathname, error);
    }
  }));
}

self.addEventListener('install', event => {
  event.waitUntil(precacheApplicationShell());
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) return;
  // Private project/API responses must not enter the public app-shell cache.
  if (requestUrl.pathname.includes('/api/')) return;

  event.respondWith(
    fetch(request).then(response => {
      if (response.ok && request.destination !== 'document') {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') return caches.match('./index.html');
      return Response.error();
    })
  );
});
