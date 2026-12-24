const ASSET_CACHE = "polestar-assets-v1";
const ASSET_TIMEOUT = 8000;

// Boot verification screen (clean ring -> check) and background asset cache warmer.
export function initBootScreen({ onRetry } = {}) {
  const screen = document.getElementById("boot-screen");
  const statusEl = document.getElementById("boot-status");
  const bar = document.getElementById("boot-progress-fill");
  const barWrap = document.getElementById("boot-progress");
  const retry = document.getElementById("boot-retry");
  let closed = false;
  const checking = () => Boolean(screen) && screen.dataset.state === "checking";
  const setState = (state) => { if (screen) screen.dataset.state = state; };
  const api = {
    status(text) { if (statusEl && text && checking()) statusEl.textContent = text; },
    progress(done, total) {
      if (!bar || !barWrap) return;
      barWrap.hidden = !(total > 0);
      bar.style.width = `${total > 0 ? Math.round(Math.min(1, done / total) * 100) : 0}%`;
      api.status(`loading icons and images ${Math.min(done, total)}/${total}`);
    },
    ready() {
      if (closed || !screen) return Promise.resolve();
      closed = true;
      setState("verified");
      if (statusEl) statusEl.textContent = "verified";
      if (barWrap) barWrap.hidden = true;
      if (retry) retry.hidden = true;
      return new Promise((resolve) => {
        setTimeout(() => {
          screen.classList.add("is-done");
          setTimeout(() => { screen.hidden = true; screen.remove(); resolve(); }, 620);
        }, 640);
      });
    },
    fail(message) {
      if (closed || !screen) return;
      setState("error");
      if (statusEl) statusEl.textContent = message || "could not start. try again.";
      if (barWrap) barWrap.hidden = true;
      if (retry) retry.hidden = false;
    }
  };
  if (screen) {
    screen.hidden = false;
    setState("checking");
    if (statusEl) statusEl.textContent = "checking your browser";
    if (barWrap) barWrap.hidden = true;
  }
  if (retry && typeof onRetry === "function") {
    retry.onclick = () => {
      retry.hidden = true;
      setState("checking");
      api.status("checking your browser");
      onRetry();
    };
  }
  return api;
}

// Fetch every icon, logo and favicon into Cache Storage (the service worker serves them cache-first).
export async function warmAssets({ icons = [], images = [], favicons = [], onProgress } = {}) {
  const urls = [...icons.map((name) => `/tabler/${name}.svg`), ...images, ...favicons]
    .filter((value, index, list) => typeof value === "string" && value && list.indexOf(value) === index);
  const texts = new Map();
  if (!("caches" in window) || !urls.length) return texts;
  let cache;
  try { cache = await caches.open(ASSET_CACHE); } catch { return texts; }
  let done = 0;
  let cursor = 0;
  if (onProgress) onProgress(0, urls.length);
  async function warm(url) {
    const absolute = new URL(url, location.origin).href;
    const isIcon = url.startsWith("/tabler/");
    const readIcon = async (source) => {
      if (!isIcon) return;
      try { const text = await source.text(); if (text) texts.set(url, text); } catch {}
    };
    const cached = await cache.match(absolute);
    if (cached) { await readIcon(cached); return; }
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ASSET_TIMEOUT) : undefined;
    const response = await fetch(absolute, { credentials: "same-origin", signal });
    if (!response.ok) return;
    await cache.put(absolute, response.clone());
    await readIcon(response);
  }
  async function worker() {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      try { await warm(url); } catch {}
      done += 1;
      if (onProgress) onProgress(done, urls.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, urls.length) }, () => worker()));
  return texts;
}
