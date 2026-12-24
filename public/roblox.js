export function createRobloxPage({ getWisp, playSound }) {
  const sound = typeof playSound === "function" ? playSound : () => {};
  const soundDocs = new WeakSet();
  const playUiSound = (name) => { try { sound(name); } catch {} };
  const page = document.createElement("section");
  page.className = "roblox-page";
  const frame = document.createElement("iframe");
  frame.className = "roblox-frame";
  frame.title = "Roblox";
  frame.allow = "autoplay; fullscreen; gamepad; clipboard-read; clipboard-write";
  frame.setAttribute("allowfullscreen", "");
  page.append(frame);

  const MAX_RETRIES = 2;
  const RETRY_DELAY_MS = 1200;
  const LOAD_TIMEOUT_MS = 15000;
  const BLOX_URL = /^https?:\/\/[^/]+\/blox\//i;
  let launch = {};
  let pendingLaunch = null;
  let loadedWisp = "";
  let theme = "";
  let retries = 0;
  let retryTimer = 0;
  let loadTimer = 0;
  let loadToken = 0;
  let errorObserver = null;

  const currentWisp = () => {
    try { return typeof getWisp === "function" ? String(getWisp() || "") : ""; } catch { return ""; }
  };

  function cleanLaunch(value = {}) {
    const next = {};
    for (const key of ["placeId", "gameInstanceId", "userId"]) {
      const item = value?.[key];
      if (item) next[key] = String(item);
    }
    return next;
  }

  function playerUrl(nextLaunch, wisp) {
    const url = new URL("/blox/", location.origin);
    for (const [key, value] of Object.entries(nextLaunch)) url.searchParams.set(key, value);
    if (/^wss?:\/\//i.test(wisp)) url.searchParams.set("wisp", wisp);
    return url.href;
  }

  function clearLoadTimer() {
    clearTimeout(loadTimer);
    loadTimer = 0;
  }

  function retry(reason) {
    if (!frame.dataset.url || retryTimer) return;
    if (retries >= MAX_RETRIES) {
      frame.dataset.failed = "1";
      console.warn("[blox] page did not load:", reason);
      return;
    }
    retries += 1;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      load(true);
    }, RETRY_DELAY_MS);
  }

  function watchBootError(doc) {
    try { errorObserver?.disconnect(); } catch {}
    errorObserver = null;
    const panel = doc.querySelector(".loading-error-panel");
    const title = doc.querySelector("#loading-error-title");
    if (!panel || typeof MutationObserver !== "function") return;
    const check = () => {
      if (panel.hidden || !/could not start/i.test(title?.textContent || "")) return;
      try { errorObserver?.disconnect(); } catch {}
      errorObserver = null;
      retry("Roblox could not start");
    };
    errorObserver = new MutationObserver(check);
    errorObserver.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    if (title) errorObserver.observe(title, { childList: true, characterData: true, subtree: true });
    check();
  }

  // Plays Polestar interface sounds for clicks and changes inside the Roblox page.
  function attachInterfaceSounds(doc) {
    if (!doc || soundDocs.has(doc)) return;
    soundDocs.add(doc);
    doc.addEventListener("click", (event) => {
      const target = event.target?.closest?.("button, [role=tab], [role=button]");
      if (!target || target.disabled) return;
      if (target.closest(".session-tabs [role=tab]")) return playUiSound("tab");
      if (target.closest("[data-action=\"back\"], #loading-cancel")) return playUiSound("close");
      if (target.closest(".launcher-games button")) return playUiSound("open");
      if (target.closest(".launcher-signin, .launcher form button, .session button, #loading-error-leave")) return playUiSound("press");
      playUiSound("click");
    }, true);
    doc.addEventListener("change", (event) => {
      const target = event.target;
      if (!target?.matches) return;
      if (target.matches("input[type=checkbox]")) playUiSound(target.checked ? "toggleOn" : "toggleOff");
      else if (target.matches("select, input[type=radio]")) playUiSound("tap");
    }, true);
  }

  function watchLoadTimeout(token) {
    clearLoadTimer();
    loadTimer = setTimeout(() => {
      if (frame.dataset.token !== token || frame.dataset.waiting !== "1") return;
      frame.dataset.waiting = "";
      retry("Load timed out");
    }, LOAD_TIMEOUT_MS);
  }

  // Loads frame.dataset.url. With force, reloads even when src is unchanged.
  // A real /blox/ page is reloaded in place so its placeId and other params stay.
  function load(force = false) {
    const url = frame.dataset.url;
    if (!url) return;
    const same = frame.getAttribute("src") === url;
    if (!force && same && frame.dataset.failed !== "1") return;
    clearTimeout(retryTimer);
    retryTimer = 0;
    clearLoadTimer();
    if (frame.dataset.failed === "1") retries = 0;
    frame.dataset.failed = "";
    const token = String(++loadToken);
    frame.dataset.token = token;
    frame.dataset.waiting = "1";
    if (force && same) {
      try {
        const href = frame.contentWindow?.location?.href || "";
        if (BLOX_URL.test(href)) {
          frame.contentWindow.location.reload();
          watchLoadTimeout(token);
          return;
        }
      } catch {}
    }
    frame.src = url;
    watchLoadTimeout(token);
  }

  function checkLoaded() {
    let doc = null;
    let href = "";
    try {
      doc = frame.contentDocument;
      href = doc?.location?.href || "";
    } catch {}
    if (!doc || !BLOX_URL.test(href)) {
      retry("The page did not load");
      return;
    }
    watchBootError(doc);
    attachInterfaceSounds(doc);
  }

  frame.addEventListener("load", () => {
    postTheme();
    if (!frame.getAttribute("src")) return;
    frame.dataset.waiting = "";
    clearLoadTimer();
    checkLoaded();
  });

  function open(next = {}) {
    const nextLaunch = cleanLaunch(next);
    const wisp = currentWisp();
    const nextUrl = playerUrl(nextLaunch, wisp);
    const changed = frame.dataset.url !== nextUrl;
    if (changed) retries = 0;
    launch = nextLaunch;
    loadedWisp = wisp;
    frame.dataset.url = nextUrl;
    load(changed);
  }

  // Remembers a launch for the next Roblox tab that has no page yet.
  function setLaunch(next = {}) {
    pendingLaunch = cleanLaunch(next);
  }

  function ensureOpen(next = {}) {
    const given = cleanLaunch(next);
    const queued = pendingLaunch;
    pendingLaunch = null;
    if (Object.keys(given).length) {
      open(given);
      return;
    }
    if (!frame.getAttribute("src") || !frame.dataset.url) {
      open(queued || {});
      return;
    }
    if (frame.dataset.failed === "1") load(true);
  }

  function syncWisp() {
    if (!frame.getAttribute("src")) { ensureOpen(); return; }
    if (currentWisp() === loadedWisp) return;
    open(launch);
  }

  function postTheme() {
    if (!theme) return;
    try { frame.contentWindow?.postMessage({ type: "polestar-theme", theme }, location.origin); } catch {}
  }

  function applyTheme(next) {
    theme = next || "";
    page.dataset.theme = theme;
    postTheme();
  }

  return {
    page,
    frame,
    open,
    setLaunch,
    ensureOpen,
    syncWisp,
    applyTheme
  };
}
