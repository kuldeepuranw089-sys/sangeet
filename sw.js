/* संगीत — offline service worker */
const SHELL = 'sangeet-shell-v1';
const MEDIA = 'sangeet-media-v1';
const SHELL_FILES = ['./', './index.html', './styles.css', './app.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.allSettled(SHELL_FILES.map((f) => c.add(new Request(f, { cache: 'reload' }))));
    try {
      const res = await fetch('./songs.json', { cache: 'no-cache' });
      if (res.ok) {
        const list = await res.json();
        await c.put('./songs.json', new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } }));
        const m = await caches.open(MEDIA);
        await Promise.allSettled(list.map((t) => m.add('./' + encodeURIComponent(t.file))));
      }
    } catch (err) { /* offline install: songs get cached on first play */ }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== SHELL && k !== MEDIA).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cached = await caches.match('./index.html');
      return cached || fetch(req).catch(() => caches.match('./'));
    })());
    return;
  }

  e.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: false });
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res && res.ok && res.status === 200) {
        const store = /\.mp3$/i.test(url.pathname) ? MEDIA : SHELL;
        const c = await caches.open(store);
        c.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return cached || Response.error();
    }
  })());
});
