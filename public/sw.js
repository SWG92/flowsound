// 只接管同源静态图标和断网导航，不触碰流媒体、Range、RSC、API 或其他应用的缓存。
const CACHE = "flowsound-v3";
const ASSETS = ["/icon-192.png", "/icon-512.png", "/icon-192.svg", "/icon-512.svg", "/apple-touch-icon.png", "/offline.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => /^flowsound-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k))
  )));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || request.headers.has("range") ||
      url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.match("/offline.html", { cacheName: CACHE })) ||
      new Response(
        '<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FlowSound</title><h1>暂时无法连接</h1><p>音乐播放需要联网。恢复连接后，请重新加载。</p><a href="">重新加载</a></html>',
        { headers: { "Content-Type": "text/html;charset=utf-8" } }
      )
    ));
  } else if (!url.search && ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: CACHE })
      .then((cached) => cached || fetch(request)));
  }
});
