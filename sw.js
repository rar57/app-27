// Primer la xarxa i, sense cobertura, la còpia desada. Només els fitxers de l'app:
// les dades de Supabase no es desen mai aquí.
const CACHE = "entrenos-v10";
const FILES = ["./", "app.css", "app.js", "data.js", "coach.js", "gym.js", "config.js", "manifest.webmanifest", "icon-180.png", "icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith("entrenos-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // «no-cache»: GitHub Pages deixa desar els fitxers 10 minuts i les versions noves tardarien a sortir.
    fetch(e.request.url, { cache: "no-cache" })
      .then((r) => {
        if (r.ok) {
          const copy = r.clone();
          e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
        }
        return r;
      })
      .catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()),
  );
});
