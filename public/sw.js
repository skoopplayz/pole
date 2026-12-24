importScripts("/controller/controller.sw.js");
importScripts("/uv/uv.bundle.js", "/uv.config.js", "/uv/uv.sw.js");
const ultraviolet = new UVServiceWorker();
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const waitingRoutes = new Set();
const articleLoads = new Map();

// Icons, fonts, logos and favicons are kept in Cache Storage and served cache-first.
const ASSET_CACHE = "polestar-assets-v1";
function isCachedAsset(url) {
  if (url.origin !== self.location.origin) return false;
  const path = url.pathname;
  if (path.startsWith("/tabler/") || path.startsWith("/fonts/") || path === "/api/favicon") return true;
  if (path.startsWith("/~/") || path.startsWith("/service/") || path.startsWith("/invisiproxy/") || path.startsWith("/stomp/")) return false;
  return /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?)$/i.test(path);
}
async function trimAssetCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= 520) return;
    const removable = keys.filter((key) => {
      const path = new URL(key.url).pathname;
      return !path.startsWith("/tabler/") && !path.startsWith("/fonts/");
    });
    for (const key of removable.slice(0, Math.min(120, keys.length - 500))) await cache.delete(key);
  } catch {}
}
async function assetResponse(request) {
  let cache = null;
  try { cache = await caches.open(ASSET_CACHE); } catch {}
  const cached = cache ? await cache.match(request.url, { ignoreVary: true }).catch(() => null) : null;
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (cache && response.ok && response.type === "basic") {
      void cache.put(request.url, response.clone()).then(() => trimAssetCache(cache)).catch(() => {});
    }
    return response;
  } catch {
    return Response.error();
  }
}

// Every image is kept in Cache Storage and served cache-first, including proxied page images.
const IMAGE_CACHE = "polestar-images-v1";
function isCacheableImage(request, url) {
  if (request.method !== "GET" || request.destination !== "image") return false;
  if (url.origin === self.location.origin) {
    const path = url.pathname;
    if (path.startsWith("/stomp/") || path.startsWith("/invisiproxy/") || path.startsWith("/scram/") || path.startsWith("/uv/") || path.startsWith("/controller/") || path.startsWith("/utils/")) return false;
  }
  return true;
}
async function trimImageCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= 700) return;
    for (const key of keys.slice(0, Math.min(160, keys.length - 600))) await cache.delete(key);
  } catch {}
}
async function imageFromCache(event, url) {
  let cache = null;
  try { cache = await caches.open(IMAGE_CACHE); } catch {}
  const key = event.request.url;
  const cached = cache ? await cache.match(key, { ignoreVary: true }).catch(() => null) : null;
  if (cached) return cached;
  let response;
  try {
    if (url.origin === self.location.origin && url.pathname.startsWith("/service/")) response = await ultraviolet.fetch(event);
    else if (url.origin === self.location.origin && url.pathname.startsWith("/~/sj/")) response = await routeWhenReady(event);
    else response = await fetch(event.request);
  } catch {
    return Response.error();
  }
  if (cache && (response.ok || response.type === "opaque")) {
    void cache.put(key, response.clone()).then(() => trimImageCache(cache)).catch(() => {});
  }
  return response;
}

function repeatedArticleLoad(request, url) {
  if (request.mode !== "navigate" || request.destination !== "iframe") return false;
  const match = url.pathname.match(/^\/~\/sj\/([^/]+\/[^/]+)\/(.+)$/);
  if (!match) return false;
  let article;
  try { article = new URL(decodeURIComponent(match[2])); }
  catch { return false; }
  if (!/(^|\.)wikipedia\.org$/.test(article.hostname)) return false;
  const now = Date.now();
  for (const [key, times] of articleLoads) {
    if (now - times.at(-1) > 10000) articleLoads.delete(key);
  }
  const key = match[1] + article.pathname;
  const times = (articleLoads.get(key) || []).filter(time => now - time < 10000);
  if (times.length >= 3) return true;
  articleLoads.set(key, [...times, now]);
  return false;
}
self.addEventListener("message", (event) => {
  if (event.data?.$controller$init) {
    for (const check of waitingRoutes) check();
  }
});

async function routeWhenReady(event) {
  if (!$scramjetController.shouldRoute(event)) {
    const ready = await new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timeout);
        waitingRoutes.delete(check);
        resolve(value);
      };
      const check = () => {
        if ($scramjetController.shouldRoute(event)) finish(true);
      };
      const timeout = setTimeout(() => finish(false), 5000);
      waitingRoutes.add(check);
      check();
    });
    if (!ready) return new Response("Polestar is reconnecting its proxy controller. Reload this page or reopen the tab.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
    });
  }
  try {
    return await $scramjetController.route(event);
  } catch (error) {
    console.error("Polestar proxy request failed", error);
    return new Response("Polestar could not load this resource. Check the Wisp connection and retry.", {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
    });
  }
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "GET" && isCachedAsset(url)) {
    event.respondWith(assetResponse(event.request));
    return;
  }
  if (isCacheableImage(event.request, url)) {
    event.respondWith(imageFromCache(event, url));
    return;
  }
  if (url.origin === self.location.origin && url.pathname.startsWith("/service/")) {
    event.respondWith(ultraviolet.fetch(event));
    return;
  }
  if (url.origin === self.location.origin && url.pathname.startsWith("/~/sj/")) {
    if (repeatedArticleLoad(event.request, url)) {
      event.respondWith(new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }));
      return;
    }
    event.respondWith(routeWhenReady(event));
  }
});
