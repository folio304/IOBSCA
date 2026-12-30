// Lets the app be installed and open quickly. It keeps only the screens, never any audit data.
const CACHE = 'awm-2';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'manifest.webmanifest', 'images/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('awm-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return; // Google server requests are never touched
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const n = await fetch(r.url, { cache: 'no-cache' }); // newest screens first
      if (n.ok) c.put(r.url.split(/[?#]/)[0], n.clone());
      return n;
    } catch (err) {
      return (await c.match(r.url.split(/[?#]/)[0])) || (r.mode === 'navigate' && await c.match('index.html')) || Response.error();
    }
  })());
});
