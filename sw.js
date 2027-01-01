// Permite abrir a app sem internet (depois de a abrires uma vez com internet)
const CACHE = 'roulote-v2';
const FILES = ['./', 'index.html', 'styles.css', 'script.js'];

self.addEventListener('install', e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
    // só apaga versões antigas desta app
    e.waitUntil(caches.keys()
        .then(keys => Promise.all(keys.filter(k => k.startsWith('roulote-') && k !== CACHE).map(k => caches.delete(k))))
        .then(() => self.clients.claim()));
});

// Tenta a internet primeiro; se falhar ou demorar mais de 3 segundos usa a cópia guardada
self.addEventListener('fetch', e => {
    if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
    const online = fetch(e.request).then(async r => {
        if (r.ok) { const c = await caches.open(CACHE); await c.put(e.request, r.clone()); }
        return r;
    });
    const saved = () => caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true }));
    const slow = new Promise(ok => setTimeout(ok, 3000)).then(saved).then(r => r || online);
    e.respondWith(Promise.race([online, slow]).catch(() => saved().then(r => r || Response.error())));
    e.waitUntil(online.catch(() => {}));
});
