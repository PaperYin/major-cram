const CACHE_NAME = "wengu-major-cram-v8";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./data.js",
  "./manifest.json",
  "./icon.svg",
  "./vendor/markdown-it.min.js",
  "./vendor/katex.min.css",
  "./vendor/katex.min.js",
  "./vendor/auto-render.min.js",
  "./assets/major/ch01-target.png",
  "./vendor/fonts/KaTeX_AMS-Regular.woff2",
  "./vendor/fonts/KaTeX_Caligraphic-Bold.woff2",
  "./vendor/fonts/KaTeX_Caligraphic-Regular.woff2",
  "./vendor/fonts/KaTeX_Fraktur-Bold.woff2",
  "./vendor/fonts/KaTeX_Fraktur-Regular.woff2",
  "./vendor/fonts/KaTeX_Main-Bold.woff2",
  "./vendor/fonts/KaTeX_Main-BoldItalic.woff2",
  "./vendor/fonts/KaTeX_Main-Italic.woff2",
  "./vendor/fonts/KaTeX_Main-Regular.woff2",
  "./vendor/fonts/KaTeX_Math-BoldItalic.woff2",
  "./vendor/fonts/KaTeX_Math-Italic.woff2",
  "./vendor/fonts/KaTeX_SansSerif-Bold.woff2",
  "./vendor/fonts/KaTeX_SansSerif-Italic.woff2",
  "./vendor/fonts/KaTeX_SansSerif-Regular.woff2",
  "./vendor/fonts/KaTeX_Script-Regular.woff2",
  "./vendor/fonts/KaTeX_Size1-Regular.woff2",
  "./vendor/fonts/KaTeX_Size2-Regular.woff2",
  "./vendor/fonts/KaTeX_Size3-Regular.woff2",
  "./vendor/fonts/KaTeX_Size4-Regular.woff2",
  "./vendor/fonts/KaTeX_Typewriter-Regular.woff2"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const isAsset = url.pathname.includes("/vendor/") || url.pathname.includes("/assets/") || url.pathname.endsWith(".svg");
  if (isAsset) {
    event.respondWith(
      caches.match(event.request).then(cached => cached || fetch(event.request).then(resp => {
        if (resp && resp.status === 200 && resp.type === "basic") {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return resp;
      }).catch(() => caches.match("./index.html")))
    );
    return;
  }
  event.respondWith(
    fetch(event.request).then(resp => {
      if (resp && resp.status === 200 && resp.type === "basic") {
        const clone = resp.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
      }
      return resp;
    }).catch(() => caches.match(event.request).then(cached => cached || caches.match("./index.html")))
  );
});
