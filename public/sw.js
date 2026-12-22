importScripts("/controller/controller.sw.js");
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const waitingRoutes = new Set();
const articleLoads = new Map();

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

async function routePeekConfig(event) {
  const response = await routeWhenReady(event);
  if (response.ok) {
    const config = await response.clone().json().catch(() => null);
    if (Array.isArray(config?.supportedModels)) return response;
  }
  const retry = await fetch("/api/peek-config", { credentials: "omit", cache: "no-store" }).catch(() => null);
  return retry?.ok ? retry : response;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith("/~/sj/")) {
    if (repeatedArticleLoad(event.request, url)) {
      event.respondWith(new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }));
      return;
    }
    const peekConfig = event.request.method === "GET" &&
      /^\/~\/sj\/[^/]+\/[^/]+\/https%3A%2F%2Fpeekon\.top%2Fapi%2Fconfig$/i.test(url.pathname);
    event.respondWith(peekConfig ? routePeekConfig(event) : routeWhenReady(event));
  }
});
