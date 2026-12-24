import { createTransport, normalizeWispUrl, probeWisp } from "./transport.js";
import { initBackground } from "./background.js";
import { connectFallback, createFallbackFrame } from "./fallback.js";
import { createCloudPage } from "./cloud.js";
import { createAiPage } from "./ai.js";
import { createRobloxPage } from "./roblox.js";
import { createExtensionsPage } from "./extensions.js";
import { createKyroLauncher } from "./kyro.js";
import { addressLabel } from "./address-display.js";
import { bindSuggestions } from "./suggestions.js";
import { initContextPanel } from "./contextpanel.js";
import { engineLogo, proxyEngineLogo } from "./engine-logos.js";
import { initBootScreen, warmAssets } from "./preloader.js";
import { createSoundKit } from "./sound.js";

const elements = {
  addressForm: document.querySelector("#address-form"), address: document.querySelector("#address-input"), back: document.querySelector("#back-button"), forward: document.querySelector("#forward-button"), reload: document.querySelector("#reload-button"), bookmarkPage: document.querySelector("#bookmark-page"), splitButton: document.querySelector("#split-button"), fullscreenButton: document.querySelector("#fullscreen-button"),
  tabs: document.querySelector("#tab-list"), frames: document.querySelector("#frames"), startPage: document.querySelector("#start-page"), newTab: document.querySelector("#new-tab-button"), sidebar: document.querySelector("#sidebar"), sidebarToggle: document.querySelector("#sidebar-toggle"),
  settings: document.querySelector("#settings-modal"), settingsButton: document.querySelector("#settings-button"), settingsForm: document.querySelector("#settings-form"), searchEngine: document.querySelector("#search-engine"), wispUrl: document.querySelector("#wisp-url"), cloakPreset: document.querySelector("#cloak-preset"), cloakPresets: document.querySelector("#cloak-presets"), glass: document.querySelector("#glass-toggle"), motion: document.querySelector("#motion-toggle"), recentsToggle: document.querySelector("#recents-toggle"), connection: document.querySelector("#connection-state"),
  status: document.querySelector("#status-pill"), clock: document.querySelector("#clock"), greeting: document.querySelector("#greeting"), startSearchForm: document.querySelector("#start-search-form"), startSearch: document.querySelector("#start-search-input"), suggestions: document.querySelector("#search-suggestions"), recentGrid: document.querySelector("#recent-grid"), clearRecents: document.querySelector("#clear-recents"),
  clearCache: document.querySelector("#clear-cache"), clearAllData: document.querySelector("#clear-all-data"), blankTabs: document.querySelector("#blank-tabs-toggle")
};

const SEARCH_ENGINES = { duckduckgo: "https://duckduckgo.com/?q=", google: "https://www.google.com/search?q=", brave: "https://search.brave.com/search?q=", bing: "https://www.bing.com/search?q=", startpage: "https://www.startpage.com/sp/search?query=" };
const searchAnchor = document.createElement("div");
searchAnchor.className = "search-anchor";
elements.startSearchForm.before(searchAnchor);
searchAnchor.append(elements.startSearchForm, elements.suggestions);
const DEFAULT_SETTINGS = { transport: "libcurl", proxyEngine: "scramjet", searchEngine: "duckduckgo", wispUrl: "", cloak: false, cloakPreset: "off", theme: "aurora", glass: true, reducedMotion: false, recents: true, suggestions: true, compactTabs: false, showClock: true, restoreTabs: true, startShortcuts: true, cloudDensity: "comfortable", blankNewTab: false };
function readStored(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function escapeText(value) { return String(value).replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[character])); }
let settings = { ...DEFAULT_SETTINGS, ...readStored("polestar-settings", {}) };
if (!settings.cloakPreset && settings.cloak) settings.cloakPreset = "newtab";
const CLOAK_PRESETS = {
  off: { name: "Off", title: "New Tab", lucide: "eye-off" },
  newtab: { name: "New Tab", title: "New Tab" },
  classroom: { name: "Google Classroom", title: "Google Classroom", icon: "/cloak/classroom.png" },
  docs: { name: "Google Docs", title: "Google Docs", icon: "/cloak/docs.png" },
  canvas: { name: "Canvas", title: "Canvas", icon: "/cloak/canvas.png" },
  quizlet: { name: "Quizlet", title: "Quizlet", icon: "/cloak/quizlet.png" },
  coursera: { name: "Coursera", title: "Coursera", icon: "/cloak/coursera.png" }
};
function cloakPresetKey() { const key = settings.cloakPreset || (settings.cloak ? "newtab" : "off"); return CLOAK_PRESETS[key] ? key : "off"; }
function applyCloak(key) {
  const preset = CLOAK_PRESETS[key] || CLOAK_PRESETS.off;
  document.title = preset.title;
  let icon = document.getElementById("page-favicon");
  if (preset.icon) {
    if (!icon) {
      icon = document.createElement("link");
      icon.id = "page-favicon";
      icon.rel = "icon";
      document.head.append(icon);
    }
    icon.type = "image/png";
    icon.href = preset.icon;
  } else if (icon) icon.remove();
}
let recentPages = readStored("polestar-recents", []);
let bookmarks = readStored("polestar-bookmarks", []).filter((item) => item && /^https?:\/\//i.test(item.url || ""));
const PROXY_ENGINE_LABELS = { scramjet: "Scramjet", uv: "Ultraviolet (UV)", invisiproxy: "InvisiProxy LTS", powermouse: "PowerMouse", dynamo: "Dynamo (experimental)" };
const INVISIPROXY_PATH = "/invisiproxy/s";
const POWERMOUSE_PATH = "/stomp/";
const engineName = () => PROXY_ENGINE_LABELS[settings.proxyEngine] || "Scramjet";
let controller; let sapphire; let proxyTransport; let engineReady = false; let activeTabId; let splitTabId; let tabCount = 0;
let powerMouseController = null; let powerMousePending = null;
let persistTabs = false;
let lastWebTabId = null;
function isWebTab(tab) { return Boolean(tab && !tab.internal && !tab.isNewTab && /^https?:\/\//i.test(tab.url || "")); }
let blankCloakDone = false;
let agentTabLock = null;
const tabs = [];

let soundEnabled = readStored("polestar-sounds", true);
const sound = createSoundKit(() => soundEnabled);
const boot = initBootScreen({ onRetry: () => { bootEngineDone = false; boot.status("checking your browser"); void initializeEngine(); } });
let bootEngineDone = false;
let bootPreloadDone = false;
let bootFinished = false;
let setupPending = !localStorage.getItem("polestar-setup-complete");
function finishBootIfReady() {
  if (bootFinished || !bootEngineDone || !bootPreloadDone) return;
  bootFinished = true;
  sound.play("boot");
  const verified = boot.ready();
  if (setupPending) {
    setupPending = false;
    Promise.resolve(verified).then(() => openSetup());
  }
}

function updateClock() { const now = new Date(); elements.clock.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); const hour = now.getHours(); elements.greeting.textContent = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"; }
function isUrl(value) { return /^(https?:\/\/|localhost(?::\d+)?(?:\/|$)|(?:[\w-]+\.)+[a-z]{2,}(?:\/|$))/i.test(value); }
function resolveInput(value) { const trimmed = value.trim(); if (!trimmed) return null; if (/^about:blank$/i.test(trimmed)) return "about:blank"; const internal = trimmed.toLowerCase().replace(/^polestar:\/\/kyro\/?$/, "polestar://cloud"); if (["polestar://cloud", "polestar://settings", "polestar://ai", "polestar://roblox", "polestar://extensions"].includes(internal)) return internal; if (isUrl(trimmed)) return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`; return `${SEARCH_ENGINES[settings.searchEngine]}${encodeURIComponent(trimmed)}`; }
function labelForUrl(url) { try { return new URL(url).hostname.replace(/^www\./, "") || "New Tab"; } catch { return "New Tab"; } }
const INTERNAL_TITLES = { cloud: "Cloud", ai: "AI", roblox: "Roblox", extensions: "Extensions", settings: "Settings" };
function internalFromUrl(url) { const match = /^polestar:\/\/(cloud|settings|ai|roblox|extensions|kyro|games)\/?$/i.exec(String(url || "").trim()); if (!match) return null; const name = match[1].toLowerCase(); return name === "kyro" || name === "games" ? "cloud" : name; }
function internalTitle(internal) { return INTERNAL_TITLES[internal] || internal || ""; }
function internalIcon(internal) { return internal === "cloud" ? "cloud" : internal === "ai" ? "sparkles" : internal === "extensions" ? "puzzle" : "settings-2"; }
function internalIconMarkup(internal) { return internal === "roblox" ? '<img class="internal-icon-img" src="/roblox-logo.png" alt="">' : `<i data-lucide="${internalIcon(internal)}"></i>`; }
function faviconForUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return `/api/favicon?domain=${encodeURIComponent(host)}`;
  } catch { return ""; }
}
function isBraveSearchUrl(url) { try { return /(^|\.)search\.brave\.com$/i.test(new URL(url).hostname); } catch { return false; } }
function isInstagramUrl(url) { try { return /(^|\.)instagram\.com$/i.test(new URL(url).hostname); } catch { return false; } }
function isGoogleUrl(url) { try { return /(^|\.)google\.(com|[a-z]{2,3}(\.[a-z]{2})?)$/i.test(new URL(url).hostname); } catch { return false; } }
function updateDocumentCloak() { applyCloak(cloakPresetKey()); }

function applyAppearance() { document.body.dataset.theme = settings.theme; document.body.dataset.cloudDensity = settings.cloudDensity; document.body.classList.toggle("no-glass", !settings.glass); document.body.classList.toggle("reduce-motion", settings.reducedMotion); document.body.classList.toggle("compact-tabs", settings.compactTabs); document.body.classList.toggle("hide-start-shortcuts", !settings.startShortcuts); document.querySelector(".start-topline").hidden = !settings.showClock; document.querySelector("meta[name=theme-color]").content = settings.theme === "light" ? "#ffffff" : settings.theme === "dark" ? "#000000" : settings.theme === "frost" ? "#1d2640" : "#08080c"; roblox?.applyTheme?.(settings.theme); }
const SEARCH_ENGINE_NAMES = { duckduckgo: "DuckDuckGo", google: "Google", brave: "Brave", bing: "Bing", startpage: "Startpage" };
function setStartPlaceholder() { const name = SEARCH_ENGINE_NAMES[settings.searchEngine] || "DuckDuckGo"; elements.startSearch.placeholder = `Search with ${name} or enter URL`; }
function updateStatus(ready) { elements.status.classList.toggle("ready", ready); elements.status.querySelector("span").textContent = ready ? `Wisp Connected · ${engineName()} Ready` : "Connecting to Polestar Wisp…"; elements.connection.classList.toggle("ready", ready); elements.connection.lastChild.textContent = ready ? ` Wisp connected — ${engineName()} ready` : " Checking Polestar Wisp status…"; }
const tablerNames = { "settings-2":"settings", gamepad:"device-gamepad-2", sparkles:"sparkles", "volume-2":"volume-2", "volume-off":"volume-off", "panel-left-close":"layout-sidebar-left-collapse", "panel-left":"layout-sidebar", "rotate-cw":"refresh", "refresh-cw":"refresh", "chevron-left":"chevron-left", "chevron-right":"chevron-right", "columns-2":"layout-columns", "globe-2":"world", globe:"world", "maximize":"maximize", "ellipsis":"dots", "pencil":"pencil", "plus":"plus", search:"search", star:"star", puzzle:"puzzle", "chevron-down":"chevron-down", history:"history", x:"x", "arrow-left":"arrow-left", "arrow-right":"arrow-right", check:"check", play:"player-play", trash:"trash", music:"music", "music-off":"music-off", copy:"copy", "eye-off":"eye-off", bolt:"bolt", "device-speaker":"device-speaker", "device-speaker-off":"device-speaker-off" };
const iconCache = new Map();
function renderIcons() {
  document.querySelectorAll("i[data-lucide]").forEach((element) => {
    if (element.dataset.lucide === "settings-2") {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.8");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.innerHTML = '<path d="M14 17H5M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>';
      element.replaceWith(svg);
      return;
    }
    const name = ["cloud", "heart"].includes(element.dataset.lucide) ? element.dataset.lucide : tablerNames[element.dataset.lucide];
    if (!name) return;
    if (!iconCache.has(name)) iconCache.set(name, fetch(`/tabler/${name}.svg`).then((response) => { if (!response.ok) throw new Error("Icon unavailable"); return response.text(); }));
    iconCache.get(name).then((svg) => {
      if (!element.isConnected) return;
      const template = document.createElement("template");
      template.innerHTML = svg;
      const icon = template.content.firstElementChild;
      icon.classList.add("tabler-icon");
      icon.setAttribute("stroke-width", "1.7");
      element.replaceWith(icon);
    }).catch(() => { if (element.isConnected) window.lucide?.createIcons({ icons: window.lucide.icons }); });
  });
}
function activeTab() { return tabs.find((tab) => tab.id === activeTabId); }
function canFavoriteTab(tab) { return Boolean(tab && !tab.isNewTab && !tab.internal && !tab.blank && /^https?:\/\//i.test(tab.url || "")); }
function updateBookmarkButton() { const tab = activeTab(); const allowed = canFavoriteTab(tab); const bookmarked = allowed && bookmarks.some((bookmark) => bookmark.url === tab.url); elements.bookmarkPage.disabled = !allowed; elements.bookmarkPage.classList.toggle("selected-control", Boolean(bookmarked)); elements.bookmarkPage.title = !allowed ? "System pages can't be favorited" : bookmarked ? "Remove favorite" : "Favorite page"; elements.bookmarkPage.querySelector("span").textContent = bookmarked ? "Remove favorite" : "Favorite page";   const topFavorite = document.querySelector("#page-favorite");
  topFavorite.hidden = !allowed;
  topFavorite.classList.toggle("selected-control", Boolean(bookmarked)); topFavorite.title = bookmarked ? "Remove favorite" : "Favorite page"; topFavorite.setAttribute("aria-label", topFavorite.title); topFavorite.setAttribute("aria-pressed", String(Boolean(bookmarked))); }
function renderRecents() {
  elements.recentGrid.replaceChildren();
  if (!settings.recents || !recentPages.length) { const message = document.createElement("p"); message.className = "empty-recents"; message.textContent = settings.recents ? "Sites you visit will appear here." : "Recent pages are disabled in Privacy settings."; elements.recentGrid.append(message); return; }
  const seen = new Set();
  for (const page of recentPages) {
    const host = labelForUrl(page.url);
    if (seen.has(host)) continue;
    seen.add(host);
    const button = document.createElement("button");
    button.className = "recent-card";
    button.title = page.url;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.alt = "";
    image.onerror = () => image.replaceWith(Object.assign(document.createElement("span"), { className: "recent-fallback", textContent: host[0].toUpperCase() }));
    image.src = faviconForUrl(page.url);
    const name = document.createElement("span");
    name.textContent = page.title || host;
    if (page.title && page.title !== host) {
      const domain = document.createElement("small");
      domain.textContent = host;
      name.append(domain);
    }
    button.append(image, name);
    button.onclick = () => navigateActive(page.url);
    elements.recentGrid.append(button);
    if (seen.size === 6) break;
  }
}
function renderBookmarks() {
  const section = document.querySelector(".bookmarks");
  section.querySelectorAll(".bookmark-row").forEach((node) => node.remove());
  bookmarks.forEach((item) => {
    const row = document.createElement("div");
    row.className = "bookmark-row";
    const button = document.createElement("button");
    button.className = "bookmark dynamic";
    button.title = item.url;
    button.innerHTML = `<span class="bookmark-icon"><img crossorigin="anonymous" src="${faviconForUrl(item.url)}" alt=""></span><span>${escapeText(item.title)}</span>`;
    button.addEventListener("click", () => navigateActive(item.url));
    const remove = document.createElement("button");
    remove.className = "remove-link";
    remove.title = `Remove ${item.title}`;
    remove.setAttribute("aria-label", remove.title);
    remove.innerHTML = '<i data-lucide="x"></i>';
    remove.addEventListener("click", () => {
      bookmarks = bookmarks.filter((bookmark) => bookmark.url !== item.url);
      localStorage.setItem("polestar-bookmarks", JSON.stringify(bookmarks));
      renderBookmarks();
      updateBookmarkButton();
    });
    row.append(button, remove);
    section.append(row);
  });
  renderIcons();
}
function rememberPage(url) { if (!settings.recents || recentPages[0]?.url === url || !/^https?:/i.test(url)) return; const title = labelForUrl(url); recentPages = [{ url, title }, ...recentPages.filter((page) => page.url !== url)].slice(0, 12); localStorage.setItem("polestar-recents", JSON.stringify(recentPages)); if (activeTab()?.isNewTab) renderRecents(); }

let engineInitialization;
function withTimeout(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); })
  ]).finally(() => clearTimeout(timer));
}
function powerMouseTransport(wispUrl, transportName) {
  return transportName === "epoxy"
    ? { module: "/epoxy/index.mjs", options: [{ wisp: wispUrl }] }
    : { module: "/libcurl/index.mjs", options: [{ wisp: wispUrl, connections: [500, 400, 200] }] };
}
async function ensurePowerMouse(wispUrl = settings.wispUrl, transportName = settings.transport) {
  if (powerMouseController) return powerMouseController;
  if (powerMousePending) return powerMousePending;
  powerMousePending = (async () => {
    if (!window.isSecureContext || !navigator.serviceWorker) throw new Error("Open Polestar over HTTPS or localhost to enable PowerMouse.");
    let StompController;
    try { ({ StompController } = await import("/stomp/controller.mjs")); }
    catch (error) { console.error("PowerMouse files failed to load", error); throw new Error("PowerMouse files could not load. Restart the server and reload Polestar."); }
    const registration = StompController.register(POWERMOUSE_PATH);
    const controller = new StompController({
      serviceworker: registration,
      transport: powerMouseTransport(normalizeWispUrl(wispUrl), transportName),
      directory: POWERMOUSE_PATH,
      renderMode: "iframe",
      errorPage: "/powermouse-error.html",
      // STomp's HTTP cache fails to revalidate cached documents on reload (`Response` with body
      // and a 304 status), which leaves restored tabs blank. Fetch fresh pages instead.
      cache: false,
      onOpen: (url) => { if (/^https?:\/\//i.test(url || "")) createTab(url); },
      onNavigate: (info, frame) => handlePowerMouseNavigate(frame, info)
    });
    await withTimeout(controller.wait(), 30000, "PowerMouse could not start. Check the Wisp connection and retry.");
    powerMouseController = controller;
    return controller;
  })().catch((error) => { powerMousePending = null; throw error; });
  return powerMousePending;
}
function handlePowerMouseNavigate(frame, info) {
  const tab = tabs.find((item) => item.frame?.element === frame.element);
  if (!tab) return;
  let changed = false;
  const url = /^https?:\/\//i.test(info?.url || "") ? info.url : "";
  if (url && url !== tab.url) {
    tab.url = url;
    rememberPage(url);
    changed = true;
  }
  const title = String(info?.title || "").trim();
  const nextTitle = tab.gameName || (title && title !== "about:blank" ? title : "") || (url ? labelForUrl(url) : "");
  if (nextTitle && nextTitle !== tab.title) {
    tab.title = frame.element.title = nextTitle;
    changed = true;
  }
  if (!changed) return;
  renderTabs();
  if (activeTabId === tab.id) syncTabUrlUi(tab);
}
function createPowerMouseFrame(tab) {
  const element = document.createElement("iframe");
  element.dataset.proxyEngine = "powermouse";
  element.className = "powermouse-frame";
  element.title = tab.title || "PowerMouse";
  element.allow = "autoplay; fullscreen; gamepad; clipboard-read; clipboard-write";
  const frame = powerMouseController.createFrame(element);
  const settle = (action, fallback) => { try { const result = action(); if (result && typeof result.catch === "function") result.catch(() => fallback?.()); } catch { fallback?.(); } };
  const failed = (error) => {
    element.classList.remove("loading");
    console.error("PowerMouse navigation failed", error);
    if (tabs.includes(tab) && tab.frame?.element === element) useFallback(tab);
  };
  element.addEventListener("load", () => element.classList.remove("loading"));
  return {
    element,
    go(url) {
      element.classList.add("loading");
      try {
        return Promise.resolve(frame.go(url)).catch(failed);
      } catch (error) {
        failed(error);
        return Promise.resolve();
      }
    },
    back() { settle(() => frame.back()); },
    forward() { settle(() => frame.forward()); },
    reload() { element.classList.add("loading"); settle(() => frame.reload(), () => element.classList.remove("loading")); },
    destroy() {
      settle(() => frame.stop());
      const position = powerMouseController?.frames.indexOf(frame) ?? -1;
      if (position >= 0) powerMouseController.frames.splice(position, 1);
    }
  };
}
async function initializeEngine() {
  if (engineInitialization) return engineInitialization;
  engineInitialization = startEngine().finally(() => { engineInitialization = null; });
  return engineInitialization;
}

async function startEngine() {
  try {
    if (!window.isSecureContext || !navigator.serviceWorker) throw new Error("Open Polestar over HTTPS or localhost to enable Scramjet.");
    if (!settings.wispUrl) {
      const response = await fetch("/api/config", { cache: "no-store" });
      if (!response.ok) throw new Error("Restart the Polestar server to load its deployment configuration.");
      settings.wispUrl = normalizeWispUrl((await response.json()).wispUrl);
    } else settings.wispUrl = normalizeWispUrl(settings.wispUrl);
    // Check the Wisp endpoint while the service worker starts, so both waits overlap.
    const wispProbe = probeWisp(settings.wispUrl);
    wispProbe.catch(() => {});
    const registration = await withTimeout(
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }),
      15000, "The browser engine took too long to start. Try again."
    );
    const updatingWorker = registration.installing || registration.waiting;
    if (updatingWorker && updatingWorker.state !== "activated") {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error("Service worker update timed out. Reload Polestar to retry.")), 20000);
        const finish = (error) => {
          clearTimeout(timeout);
          updatingWorker.removeEventListener("statechange", check);
          if (error) reject(error);
          else resolve();
        };
        const check = () => {
          if (updatingWorker.state === "activated") finish();
          else if (updatingWorker.state === "redundant") finish(new Error("Service worker update failed. Reload Polestar to retry."));
        };
        updatingWorker.addEventListener("statechange", check);
        check();
      });
    }
    await withTimeout(navigator.serviceWorker.ready, 20000, "Service worker activation timed out.");
    if (!navigator.serviceWorker.controller) {
      await withTimeout(new Promise((resolve) => {
        const check = () => {
          if (!navigator.serviceWorker.controller) return;
          navigator.serviceWorker.removeEventListener("controllerchange", check);
          resolve();
        };
        navigator.serviceWorker.addEventListener("controllerchange", check);
        check();
      }), 15000, "Service worker did not take control. Reload Polestar once.");
    }
    await wispProbe;
    const transport = await createTransport(settings);
    const api = window.$scramjetController; const utils = window.$scramjetUtils;
    controller = new api.Controller({
      serviceworker: navigator.serviceWorker.controller || registration.active,
      transport,
      scramjetConfig: { flags: { sourcemaps: false, cleanErrors: false, allowFailedIntercepts: true } },
      config: { scramjetPath: "/scram/scramjet.js", wasmPath: "/scram/scramjet.wasm", injectPath: "/controller/controller.inject.js" }
    });
    await withTimeout(controller.wait(), 20000, "Scramjet could not reconnect to its service worker. Reload Polestar once.");
    proxyTransport = transport;
    try { await withTimeout(connectFallback(transport), 15000, "Ultraviolet transport setup timed out."); }
    catch (error) { console.error("Ultraviolet fallback unavailable", error); toast("Scramjet is ready; Ultraviolet fallback could not initialize."); }
    engineReady = true; window.polestarUtils = utils; checkWisp();
    if (settings.proxyEngine === "powermouse") {
      try { await ensurePowerMouse(settings.wispUrl, settings.transport); }
      catch (error) { console.error("PowerMouse failed to start", error); toast(error.message || "PowerMouse could not start."); showConnectionError(error); }
    }
    void initializeSapphire().catch(error => console.error("Sapphire initialization failed", error));
    const selected = activeTabId;
    for (const tab of tabs) {
      if (!tab.isNewTab && !tab.frame) tab.restorePending = true;
    }
    switchTab(selected);
    bootEngineDone = true;
    finishBootIfReady();
  } catch (error) { engineReady = false; proxyTransport = null; console.error("Polestar engine failed to initialize", error); showConnectionError(error); boot.fail("Could not connect. Check your connection, then try again."); }
}

function showConnectionError(error) {
  sound.play("error");
  updateStatus(false);
  elements.status.querySelector("span").textContent = "Connection unavailable · open Settings to retry";
  elements.connection.lastChild.textContent = ` ${error.message || error}`;
}

function createTab(url = null) { const tab = { id: `tab-${++tabCount}`, url, title: url ? labelForUrl(url) : "New Tab", frame: null, isNewTab: !url }; tabs.push(tab); switchTab(tab.id); if (url) navigateTab(tab, url); return tab; }
const aiButton = document.querySelector("#ai-button");
aiButton.onclick = () => openInternal("ai");
const gamesButton = document.createElement("button");
gamesButton.id = "cloud-button";
gamesButton.className = "ai-trigger";
gamesButton.innerHTML = '<i data-lucide="cloud"></i><span>Cloud</span>';
elements.settingsButton.before(gamesButton);
const kyro = createKyroLauncher({
  getHost: () => cloud.page,
  createFrame: async iframe => {
    if (!engineReady) await initializeEngine();
    return controller.createFrame(iframe, { plugins: [] });
  },
  releaseFrame: frame => {
    const position = controller?.frames.indexOf(frame) ?? -1;
    if (position >= 0) controller.frames.splice(position, 1);
  }
});
function launchCloudGame(game) {
  if (!game) return;
  if ((game.provider || "ottaplay") === "ottaplay") { void kyro.start(game); return; }
  const target = String(game.url || "");
  if (!target) return;
  const tab = createTab();
  tab.gameName = game.name;
  navigateTab(tab, target.startsWith("/") ? location.origin + target : target);
}
function openRobloxLoginTab() {
  const target = "https://www.roblox.com/login";
  const existing = tabs.find(tab => tab.url === target);
  if (existing) { switchTab(existing.id); return; }
  createTab(target);
}
function bloxPlayerUrl(launch = {}) {
  const url = new URL("/blox/", location.origin);
  for (const key of ["placeId", "gameInstanceId", "userId"]) {
    const value = launch[key];
    if (value) url.searchParams.set(key, String(value));
  }
  let wisp = "";
  try { wisp = normalizeWispUrl(settings.wispUrl || ""); } catch {}
  if (/^wss?:\/\//i.test(wisp)) url.searchParams.set("wisp", wisp);
  return url.href;
}
function openBloxPlayer(launch = {}) {
  const url = bloxPlayerUrl(launch);
  let popup = null;
  try { popup = window.open(url, "_blank"); } catch (error) { console.error("Roblox tab failed", error); }
  if (!popup) { toast("Allow pop-ups for this site to open Roblox."); return null; }
  try { popup.focus(); } catch {}
  return popup;
}
function bloxId(value) {
  const text = String(value ?? "").trim();
  return /^[1-9]\d{0,18}$/.test(text) ? text : null;
}
function bloxServerId(value) {
  const text = String(value ?? "").trim();
  return /^[A-Za-z0-9-]{1,64}$/.test(text) ? text : null;
}
function parseRobloxLaunch(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  let placeId = null;
  let serverId = null;
  let userId = null;
  let follow = false;
  const readParams = (query) => {
    const params = new URLSearchParams(String(query || "").replace(/^\?/, ""));
    placeId = bloxId(params.get("placeId") || params.get("placeid") || params.get("place_id"));
    serverId = bloxServerId(params.get("gameInstanceId") || params.get("gameinstanceid") || params.get("game_instance_id") || params.get("serverId") || params.get("serverid"));
    userId = bloxId(params.get("userId") || params.get("userid") || params.get("user_id"));
    const mode = (params.get("launchmode") || params.get("launchMode") || "").toLowerCase();
    if (/follow/.test(mode)) follow = true;
  };
  if (/^roblox-player:/i.test(text)) {
    const body = text.slice(text.indexOf(":") + 1).replace(/^\/\//, "");
    const fields = {};
    for (const part of body.split("+")) {
      if (!part) continue;
      const at = part.indexOf(":");
      const key = (at < 0 ? part : part.slice(0, at)).trim().toLowerCase();
      let val = at < 0 ? "" : part.slice(at + 1);
      try { val = decodeURIComponent(val); } catch {}
      fields[key] = val;
    }
    follow = /follow/.test(fields.launchmode || fields.launch_mode || "") || /requestfollow/i.test(text);
    placeId = bloxId(fields.placeid ?? fields.place_id);
    serverId = bloxServerId(fields.gameinstanceid ?? fields.game_instance_id ?? fields.serverid ?? fields.jobid);
    userId = bloxId(fields.userid ?? fields.user_id);
    if (!placeId && fields.placelauncherurl) {
      try {
        const url = new URL(fields.placelauncherurl);
        if (/(^|\.)roblox\.com$/i.test(url.hostname)) {
          placeId = bloxId(url.searchParams.get("placeId"));
          serverId = serverId || bloxServerId(url.searchParams.get("gameInstanceId"));
        }
      } catch {}
    }
  } else if (/^roblox:/i.test(text)) {
    const body = text.slice(text.indexOf(":") + 1).replace(/^\/\//, "");
    const query = body.includes("?") ? body.slice(body.indexOf("?") + 1) : body;
    readParams(query);
    if (/(?:^|\/)follow(?:\/|$|\?)/i.test(text)) follow = true;
  } else {
    let url = null;
    try { url = new URL(text, "https://www.roblox.com"); } catch {}
    if (!url || !/(^|\.)roblox\.com$/i.test(url.hostname)) return null;
    if (!/(?:^|\/)games\/start\/?$/i.test(url.pathname)) return null;
    placeId = bloxId(url.searchParams.get("placeId") || url.searchParams.get("placeid"));
    serverId = bloxServerId(url.searchParams.get("gameInstanceId") || url.searchParams.get("gameinstanceid") || url.searchParams.get("serverId"));
  }
  if (follow && userId) return { userId };
  if (placeId) return serverId ? { placeId, gameInstanceId: serverId } : { placeId };
  if (userId) return { userId };
  return null;
}
function createRobloxLaunchPlugin(utils, onLaunch) {
  if (!utils?.ManagedPlugin) return null;
  const hooked = new WeakSet();
  let lastKey = "";
  let lastAt = 0;
  const emit = (launch) => {
    const key = JSON.stringify(launch);
    const now = Date.now();
    if (key === lastKey && now - lastAt < 1500) return;
    lastKey = key;
    lastAt = now;
    try { onLaunch(launch); } catch (error) { console.error("[blox-plugin]", error); }
  };
  const installInWindow = (win) => {
    if (!win || hooked.has(win)) return;
    hooked.add(win);
    try {
      const proto = win.Element && win.Element.prototype;
      if (proto && typeof proto.setAttribute === "function" && !proto.setAttribute.__polestarBlox) {
        const originalSetAttribute = proto.setAttribute;
        const wrapped = function (name, value) {
          if (typeof name === "string" && name.toLowerCase() === "src" && this && String(this.tagName || "").toUpperCase() === "IFRAME") {
            const launch = parseRobloxLaunch(value);
            if (launch) {
              emit(launch);
              try { return originalSetAttribute.call(this, name, "about:blank"); } catch { return undefined; }
            }
          }
          return originalSetAttribute.apply(this, arguments);
        };
        wrapped.__polestarBlox = true;
        proto.setAttribute = wrapped;
      }
    } catch (error) { console.warn("[blox-plugin] setAttribute hook failed", error); }
    try {
      const originalOpen = win.open;
      if (typeof originalOpen === "function" && !originalOpen.__polestarBlox) {
        const wrappedOpen = function (url, ...rest) {
          const launch = parseRobloxLaunch(url);
          if (launch) { emit(launch); return null; }
          return originalOpen.call(this, url, ...rest);
        };
        wrappedOpen.__polestarBlox = true;
        try { win.open = wrappedOpen; }
        catch { try { Object.defineProperty(win, "open", { value: wrappedOpen, configurable: true, writable: true }); } catch {} }
      }
    } catch (error) { console.warn("[blox-plugin] window.open hook failed", error); }
    try {
      win.addEventListener("click", (event) => {
        const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
        for (const node of path) {
          if (!node || node.nodeType !== 1) continue;
          const tag = String(node.tagName || "").toUpperCase();
          if (tag !== "A" && tag !== "AREA") continue;
          const raw = typeof node.getAttribute === "function" ? node.getAttribute("href") : "";
          const launch = parseRobloxLaunch(raw) || parseRobloxLaunch(node.href || "");
          if (!launch) continue;
          event.preventDefault();
          event.stopImmediatePropagation();
          emit(launch);
          return;
        }
      }, true);
    } catch (error) { console.warn("[blox-plugin] click hook failed", error); }
    try {
      const scan = () => {
        try {
          for (const frame of win.document.querySelectorAll("iframe[src]")) {
            const launch = parseRobloxLaunch(frame.getAttribute("src") || frame.src || "");
            if (!launch) continue;
            emit(launch);
            try { frame.setAttribute("src", "about:blank"); } catch {}
          }
        } catch {}
      };
      if (win.document.readyState === "loading") win.addEventListener("DOMContentLoaded", scan, { once: true });
      else scan();
    } catch {}
  };
  class RobloxLaunchPlugin extends utils.ManagedPlugin {
    constructor() { super("roblox-launch", []); }
    install(frame) {
      super.install(frame);
      this.tap(frame.hooks.init.post, (event) => {
        let host = "";
        try { host = event.client?.url?.hostname || ""; } catch {}
        if (!/(^|\.)roblox\.com$/i.test(host)) return;
        installInWindow(event.window);
        try {
          this.tap(event.client.hooks.lifecycle.navigate, (info, props) => {
            if (!props?.url || info?.type === "history" || info?.type === "hashchange") return;
            const launch = parseRobloxLaunch(props.url);
            if (launch) emit(launch);
          });
        } catch {}
      });
      try {
        this.tap(frame.hooks.fetch.intercept, (event, props) => {
          if (!event?.parsed) return;
          const destination = event.parsed.destination;
          if (destination && destination !== "document" && destination !== "iframe") return;
          let url = null;
          try { url = event.parsed.url; } catch { return; }
          if (!url || !/(^|\.)roblox\.com$/i.test(url.hostname || "")) return;
          const launch = parseRobloxLaunch(url.href || String(url));
          if (!launch) return;
          emit(launch);
          let headers = [];
          try {
            const sj = utils.getScramjet?.();
            if (sj?.ScramjetHeaders?.fromRawHeaders) {
              headers = sj.ScramjetHeaders.fromRawHeaders([
                ["cross-origin-embedder-policy", "require-corp"],
                ["cross-origin-opener-policy", "same-origin"],
                ["cross-origin-resource-policy", "same-origin"],
                ["content-type", "text/html; charset=utf-8"],
                ["cache-control", "no-store"],
              ]);
            }
          } catch {}
          props.response = { body: null, headers, status: 204, statusText: "No Content" };
        });
      } catch {}
    }
  }
  return new RobloxLaunchPlugin();
}
const cloud = createCloudPage({
  onRender: renderIcons,
  request: async url => {
    if (!engineReady) await initializeEngine();
    if (!proxyTransport) throw new Error("Proxy unavailable. Check the connection and retry.");
    const signal = AbortSignal.timeout(15000);
    const response = await proxyTransport.request(new URL(url), "GET", null, [], signal);
    return new Response(response.body, { status: response.status, headers: response.headers });
  },
  icon: name => {
    const element = document.createElement("i");
    element.dataset.lucide = name;
    return element;
  },
  launch: game => { launchCloudGame(game); },
  startKyro: game => { launchCloudGame(game); }
});
// Agent bridge: lets the AI page read and control the last website tab.
const AGENT_MAX_ELEMENTS = 160;
let agentState = { tabId: null, elements: [] };
let agentChosenTabId = null;
function agentTargetTab() {
  if (agentChosenTabId) {
    const chosen = tabs.find((tab) => tab.id === agentChosenTabId);
    if (isWebTab(chosen)) return chosen;
    agentChosenTabId = null;
  }
  const active = tabs.find((tab) => tab.id === activeTabId);
  if (isWebTab(active)) return active;
  const last = tabs.find((tab) => tab.id === lastWebTabId);
  if (isWebTab(last)) return last;
  for (let i = tabs.length - 1; i >= 0; i -= 1) if (isWebTab(tabs[i])) return tabs[i];
  return null;
}
function agentDocOf(tab) {
  try {
    const doc = tab?.frame?.element?.contentDocument;
    if (!doc || !doc.body || !doc.location || doc.location.href === "about:blank") return null;
    return doc;
  } catch { return null; }
}
function agentSleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function agentLabel(el) {
  const tag = el.tagName.toLowerCase();
  const type = String(el.getAttribute("type") || "").toLowerCase();
  const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
  let labelledby = "";
  const ids = el.getAttribute("aria-labelledby");
  if (ids) {
    try {
      labelledby = ids.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent || "").join(" ");
    } catch {}
  }
  let labels = "";
  try {
    if (el.labels && el.labels.length) labels = Array.from(el.labels).map((label) => label.innerText || label.textContent || "").join(" ");
  } catch {}
  const text = clean(el.getAttribute("aria-label") || labelledby || labels);
  const visible = clean(el.innerText || el.textContent || "");
  const placeholder = el.getAttribute("placeholder") || "";
  const title = el.getAttribute("title") || "";
  const value = (tag === "input" || tag === "button") && ["submit", "button", "reset"].includes(type) ? el.value : "";
  const raw = text || visible || value || placeholder || title || el.getAttribute("name") || el.getAttribute("alt") || "";
  return clean(raw).slice(0, 100);
}
function agentVisible(el) {
  try {
    let node = el;
    while (node && node.nodeType === 1) {
      if (node.hidden) return false;
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || style.opacity === "0") return false;
      const root = node.getRootNode?.();
      node = node.parentElement || (root && root.host) || null;
    }
    return true;
  } catch { return false; }
}
function agentRoots(doc) {
  const roots = [];
  const queue = [doc];
  while (queue.length && roots.length < 40) {
    const root = queue.shift();
    roots.push(root);
    let all = [];
    try { all = Array.from(root.querySelectorAll("*")); } catch {}
    for (const el of all) if (el.shadowRoot) queue.push(el.shadowRoot);
  }
  return roots;
}
function agentTextOf(root) {
  let out = "";
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      const value = node.nodeValue || "";
      if (value.trim()) out += value + " ";
      return;
    }
    if (node.nodeType !== 11 && node.nodeType !== 1) return;
    if (node.nodeType === 1) {
      const tag = node.tagName.toLowerCase();
      if (["script", "style", "noscript", "template"].includes(tag)) return;
      if (node.shadowRoot) walk(node.shadowRoot);
    }
    for (const child of node.childNodes || []) walk(child);
  };
  walk(root);
  return out.replace(/\s+/g, " ").trim();
}
function agentDeepActive(doc) {
  let active = doc?.activeElement || null;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}
function agentClickElement(el) {
  const win = el.ownerDocument.defaultView;
  try { el.scrollIntoView({ block: "center", inline: "center" }); } catch {}
  try { if (typeof el.focus === "function") el.focus({ preventScroll: true }); } catch {}
  let rect = { left: 0, top: 0, width: 0, height: 0 };
  try { rect = el.getBoundingClientRect(); } catch {}
  const clientX = Math.round(rect.left + rect.width / 2);
  const clientY = Math.round(rect.top + rect.height / 2);
  const base = { bubbles: true, cancelable: true, composed: true, view: win, clientX, clientY, screenX: clientX, screenY: clientY, button: 0, detail: 1 };
  const pointer = (name, buttons) => { try { el.dispatchEvent(new win.PointerEvent(name, { ...base, buttons, pointerId: 1, pointerType: "mouse", isPrimary: true })); } catch {} };
  const mouse = (name, buttons) => { try { el.dispatchEvent(new win.MouseEvent(name, { ...base, buttons })); } catch {} };
  pointer("pointerover", 0); mouse("mouseover", 0); pointer("pointerenter", 0); mouse("mouseenter", 0);
  pointer("pointerdown", 1); mouse("mousedown", 1);
  pointer("pointerup", 0); mouse("mouseup", 0);
  try {
    if (typeof el.click === "function") el.click();
    else el.dispatchEvent(new win.MouseEvent("click", { ...base, buttons: 0 }));
  } catch {
    el.dispatchEvent(new win.MouseEvent("click", { ...base, buttons: 0 }));
  }
}
function agentSelectOption(el, wantedValue) {
  const wanted = String(wantedValue ?? "").trim().toLowerCase();
  if (!wanted) return null;
  const options = Array.from(el.options || []);
  const option = options.find((entry) => entry.value.toLowerCase() === wanted)
    || options.find((entry) => (entry.textContent || "").trim().toLowerCase() === wanted)
    || options.find((entry) => (entry.textContent || "").trim().toLowerCase().includes(wanted));
  if (!option) return null;
  const win = el.ownerDocument.defaultView;
  try { if (typeof el.focus === "function") el.focus({ preventScroll: true }); } catch {}
  el.value = option.value;
  try { el.dispatchEvent(new win.Event("input", { bubbles: true, composed: true })); } catch { el.dispatchEvent(new win.Event("input", { bubbles: true })); }
  try { el.dispatchEvent(new win.Event("change", { bubbles: true, composed: true })); } catch { el.dispatchEvent(new win.Event("change", { bubbles: true })); }
  return option;
}
function agentDocs(tab) {
  const docs = [];
  const seen = new Set();
  const walk = (doc, depth) => {
    if (!doc || seen.has(doc) || depth > 2) return;
    seen.add(doc);
    docs.push(doc);
    try {
      for (const frame of doc.querySelectorAll("iframe")) {
        let child = null;
        try { child = frame.contentDocument; } catch {}
        if (child) walk(child, depth + 1);
      }
    } catch {}
  };
  walk(tab.frame?.element?.contentDocument, 0);
  return docs;
}
async function agentObserve() {
  const tab = agentTargetTab();
  if (!tab) return { ok: false, error: "No website tab is open. Open a website in another tab, then try again." };
  if (!tab.frame?.element) return { ok: false, error: "The website tab is not ready yet. Open the page again and try." };
  let doc = agentDocOf(tab);
  if (!doc) { await agentSleep(800); doc = agentDocOf(tab); }
  if (!doc) return { ok: false, error: "The website tab has no readable page yet. Wait for it to load and try again." };
  const docs = agentDocs(tab);
  const elements = [];
  const selector = [
    "a[href]", "button", "input", "textarea", "select", "summary",
    "[role=button]", "[role=link]", "[role=textbox]", "[role=searchbox]", "[role=combobox]",
    "[role=menuitem]", "[role=menuitemcheckbox]", "[role=menuitemradio]", "[role=option]",
    "[role=tab]", "[role=checkbox]", "[role=radio]", "[role=switch]", "[role=slider]",
    "[contenteditable=true]", "[contenteditable='']", "[onclick]"
  ].join(", ");
  for (const d of docs) {
    for (const root of agentRoots(d)) {
      let nodes = [];
      try { nodes = Array.from(root.querySelectorAll(selector)); } catch {}
      for (const el of nodes) {
        if (elements.length >= AGENT_MAX_ELEMENTS) break;
        if (!agentVisible(el)) continue;
        const tag = el.tagName.toLowerCase();
        const type = String(el.getAttribute("type") || "").toLowerCase();
        const role = el.getAttribute("role") || "";
        if (tag === "input" && type === "hidden") continue;
        const label = agentLabel(el);
        if (!label && tag !== "input" && tag !== "textarea" && tag !== "select" && !role) continue;
        const kind = role ? `[role=${role}]` : (type ? `[type=${type}]` : "");
        const parts = [`[${elements.length}] ${tag}${kind} "${label || role || type || tag}"`];
        if (el.disabled || el.getAttribute("aria-disabled") === "true") parts.push("(disabled)");
        if (el.getAttribute("aria-expanded") !== null) parts.push(`(expanded=${el.getAttribute("aria-expanded")})`);
        if (el.getAttribute("aria-checked") !== null) parts.push(`(checked=${el.getAttribute("aria-checked")})`);
        if (tag === "input" && (type === "checkbox" || type === "radio")) parts.push(el.checked ? "(checked)" : "(not checked)");
        if (el.getAttribute("aria-selected") !== null) parts.push(`(selected=${el.getAttribute("aria-selected")})`);
        if (el.required || el.getAttribute("aria-required") === "true") parts.push("(required)");
        if (tag === "a" && el.getAttribute("href")) parts.push(`-> ${String(el.getAttribute("href")).slice(0, 100)}`);
        if (tag === "input" || tag === "textarea") {
          const current = String(el.value || "").slice(0, 60);
          if (type === "password" && current) parts.push("(filled)");
          else if (current) parts.push(`(value="${current.replace(/\s+/g, " ")}")`);
        }
        if (tag === "select") {
          const chosen = el.selectedOptions && el.selectedOptions[0];
          if (chosen) parts.push(`(selected="${String(chosen.textContent || chosen.value || "").trim().slice(0, 50)}")`);
        }
        elements.push({ el, desc: parts.join(" ") });
      }
      if (elements.length >= AGENT_MAX_ELEMENTS) break;
    }
    if (elements.length >= AGENT_MAX_ELEMENTS) break;
  }
  agentState = { tabId: tab.id, elements };
  const text = docs.map((d) => {
    let out = "";
    try { out = d.body?.innerText || ""; } catch {}
    try {
      for (const root of agentRoots(d)) {
        if (root === d) continue;
        const shadowText = agentTextOf(root);
        if (shadowText) out += `\n${shadowText}`;
      }
    } catch {}
    return out;
  }).join("\n")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 7000);
  let scroll = "";
  try {
    const win = doc.defaultView;
    scroll = `scroll ${Math.round(win.scrollY)} of ${Math.round(Math.max(win.scrollY + win.innerHeight, doc.documentElement?.scrollHeight || 0))}`;
  } catch {}
  let url = tab.url || "";
  try { url = url || doc.location.href; } catch {}
  return { ok: true, tabId: tab.id, url, title: tab.title || doc.title || "", text, elements: elements.map((item) => item.desc), scroll };
}
async function agentSettle(tab, beforeUrl) {
  await agentSleep(900);
  for (let i = 0; i < 40; i += 1) {
    const frame = tab.frame?.element;
    const loading = frame?.classList.contains("loading");
    let ready = "complete";
    try { ready = frame?.contentDocument?.readyState || "complete"; } catch {}
    if (!loading && ready !== "loading") break;
    if (tab.url !== beforeUrl && !loading && ready === "complete" && i > 2) break;
    await agentSleep(250);
  }
  await agentSleep(450);
}
async function agentWaitForNavigation(tab, timeout = 14000) {
  const started = Date.now();
  await agentSleep(300);
  while (Date.now() - started < timeout) {
    const frame = tab.frame?.element;
    const loading = frame?.classList.contains("loading");
    let ready = "complete";
    try { ready = frame?.contentDocument?.readyState || "complete"; } catch {}
    if (!loading && ready !== "loading") { await agentSleep(500); return; }
    await agentSleep(250);
  }
}
function agentPressKey(doc, key) {
  const win = doc.defaultView;
  const target = agentDeepActive(doc) || doc.body;
  try {
    if (key === "Tab") {
      const focusables = [];
      for (const root of agentRoots(doc)) {
        let nodes = [];
        try { nodes = Array.from(root.querySelectorAll("a[href], button, input, textarea, select, [tabindex]:not([tabindex='-1']), [contenteditable=true]")); } catch {}
        for (const el of nodes) if (!el.disabled && agentVisible(el)) focusables.push(el);
      }
      const index = focusables.indexOf(target);
      const next = focusables[(index + 1 + focusables.length) % focusables.length] || focusables[0];
      if (next) next.focus();
      return;
    }
    const down = new win.KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, composed: true });
    const allowed = target.dispatchEvent(down);
    if (key === "Enter" && allowed) {
      const form = target.form || target.closest?.("form");
      if (form && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        if (typeof form.requestSubmit === "function") form.requestSubmit();
        else if (form.querySelector("button[type=submit], input[type=submit]")) form.querySelector("button[type=submit], input[type=submit]").click();
      }
    }
    target.dispatchEvent(new win.KeyboardEvent("keypress", { key, code: key, bubbles: true, cancelable: true, composed: true }));
    target.dispatchEvent(new win.KeyboardEvent("keyup", { key, code: key, bubbles: true, cancelable: true, composed: true }));
  } catch {}
}
async function agentActRaw(rawAction) {
  const action = rawAction && typeof rawAction === "object" ? rawAction : {};
  const type = String(action.action || "").toLowerCase();
  const tab = agentTargetTab();
  if (!tab) return { ok: false, detail: "No website tab is open.", observation: null };
  const fail = async (detail) => ({ ok: false, detail, observation: await agentObserve() });
  const state = agentState.tabId === tab.id ? agentState : null;
  const elementAt = (index) => {
    const n = Number(index);
    if (!state || !Number.isInteger(n)) return null;
    const item = state.elements[n];
    return item && item.el.isConnected ? item : null;
  };
  const before = tab.url;
  let detail = "";
  if (type === "navigate") {
    let url = String(action.url || "").trim();
    if (!url) return fail("No URL given.");
    if (!/^https?:\/\//i.test(url)) {
      if (/^[\w-]+(\.[\w-]+)+(?:[/:?#].*)?$/.test(url)) url = `https://${url}`;
      else return fail("The URL must start with http:// or https://.");
    }
    navigateTab(tab, url);
    detail = `Opened ${url}`;
    await agentWaitForNavigation(tab);
  } else if (type === "click") {
    const item = elementAt(action.index);
    if (!item) return fail("That element is not on the page now.");
    if (item.el.disabled || item.el.getAttribute("aria-disabled") === "true") return fail("That element is disabled.");
    try {
      agentClickElement(item.el);
    } catch (error) { return fail(`Click failed: ${error.message}`); }
    detail = `Clicked ${item.desc.replace(/^\[\d+\]\s*/, "")}`;
    await agentSettle(tab, before);
  } else if (type === "type" || type === "fill") {
    const item = elementAt(action.index);
    if (!item) return fail("That field is not on the page now.");
    const text = String(action.text ?? action.value ?? "");
    const el = item.el;
    let selectedLabel = "";
    try {
      el.scrollIntoView({ block: "center", inline: "center" });
      if (typeof el.focus === "function") el.focus({ preventScroll: true });
      const win = el.ownerDocument.defaultView;
      if (el.tagName === "SELECT") {
        const option = agentSelectOption(el, text);
        if (!option) return fail("That option is not in the dropdown.");
        selectedLabel = String(option.textContent || option.value || "").trim();
      } else if (el.isContentEditable) {
        if (!text) {
          el.textContent = "";
        } else {
          let inserted = false;
          try {
            const selection = win.getSelection();
            const range = el.ownerDocument.createRange();
            range.selectNodeContents(el);
            selection.removeAllRanges();
            selection.addRange(range);
            inserted = el.ownerDocument.execCommand("insertText", false, text);
          } catch {}
          if (!inserted) el.textContent = text;
        }
        try { el.dispatchEvent(new win.InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text })); }
        catch { el.dispatchEvent(new win.Event("input", { bubbles: true })); }
      } else {
        const proto = el.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        try { el.dispatchEvent(new win.InputEvent("beforeinput", { bubbles: true, cancelable: true, composed: true, inputType: "insertText", data: text })); } catch {}
        if (setter) setter.call(el, text); else el.value = text;
        try { el.dispatchEvent(new win.InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text })); }
        catch { el.dispatchEvent(new win.Event("input", { bubbles: true })); }
        el.dispatchEvent(new win.Event("change", { bubbles: true }));
      }
      if (action.submit) {
        const form = el.form || el.closest?.("form");
        if (form && typeof form.requestSubmit === "function") form.requestSubmit();
        else if (form && form.querySelector("button[type=submit], input[type=submit]")) form.querySelector("button[type=submit], input[type=submit]").click();
        else agentPressKey(el.ownerDocument, "Enter");
      }
    } catch (error) { return fail(`Filling failed: ${error.message}`); }
    if (el.tagName === "SELECT") detail = `Selected "${selectedLabel}" in ${item.desc.replace(/^\[\d+\]\s*/, "")}`;
    else detail = `${type === "fill" ? "Filled" : "Typed"} "${text.slice(0, 60)}" into ${item.desc.replace(/^\[\d+\]\s*/, "")}${action.submit ? " and submitted" : ""}`;
    await agentSettle(tab, before);
  } else if (type === "select") {
    const item = elementAt(action.index);
    if (!item || item.el.tagName !== "SELECT") return fail("That dropdown is not on the page now.");
    const option = agentSelectOption(item.el, action.value);
    if (!option) return fail("That option is not in the dropdown.");
    detail = `Selected "${(option.textContent || option.value).trim()}" in ${item.desc.replace(/^\[\d+\]\s*/, "")}`;
    await agentSettle(tab, before);
  } else if (type === "press") {
    const doc = agentDocOf(tab);
    if (!doc) return fail("The page is not ready.");
    const key = String(action.key || "Enter");
    agentPressKey(doc, key);
    detail = `Pressed ${key}`;
    await agentSettle(tab, before);
  } else if (type === "scroll") {
    const doc = agentDocOf(tab);
    if (!doc) return fail("The page is not ready.");
    const direction = String(action.direction || "down").toLowerCase() === "up" ? -1 : 1;
    const amount = Math.min(2500, Math.max(150, Number(action.amount) || 700));
    try { doc.defaultView.scrollBy(0, direction * amount); } catch {}
    detail = `Scrolled ${direction > 0 ? "down" : "up"}`;
    await agentSleep(700);
  } else if (type === "back" || type === "forward") {
    try { tab.frame?.[type]?.(); } catch {}
    detail = type === "back" ? "Went back" : "Went forward";
    await agentSettle(tab, before);
  } else if (type === "reload") {
    try { tab.frame?.reload?.(); } catch {}
    detail = "Reloaded the page";
    await agentSettle(tab, before);
  } else {
    return fail(`Unknown action: ${type || "(none)"}`);
  }
  return { ok: true, detail, observation: await agentObserve() };
}
async function agentAct(rawAction) {
  const returnTab = activeTabId;
  agentTabLock = returnTab;
  try { return await agentActRaw(rawAction); }
  finally {
    agentTabLock = null;
    if (returnTab && activeTabId !== returnTab && tabs.some((tab) => tab.id === returnTab)) switchTab(returnTab);
  }
}
const agentBridge = {
  target() {
    const tab = agentTargetTab();
    return tab ? { id: tab.id, url: tab.url || "", title: tab.title || "" } : null;
  },
  tabs() {
    return tabs.filter(isWebTab).map((tab) => ({ id: tab.id, title: tab.title || labelForUrl(tab.url || ""), url: tab.url || "" }));
  },
  selectTab(id) {
    const tab = tabs.find((item) => item.id === id && isWebTab(item));
    if (!tab) return false;
    agentChosenTabId = tab.id;
    return true;
  },
  observe: agentObserve,
  act: agentAct
};
const ai = createAiPage({
  icon: name => {
    const element = document.createElement("i");
    element.dataset.lucide = name;
    return element;
  },
  onRender: renderIcons,
  agent: agentBridge
});
const roblox = createRobloxPage({
  openPlayer: () => openBloxPlayer(),
  openProxyLogin: openRobloxLoginTab,
  getTheme: () => settings.theme
});
const extensions = createExtensionsPage({
  getInstalled: () => sapphire?.getInstalledExtensions() || [],
  onInstall: async (item) => {
    if (!sapphire || !engineReady) throw new Error("Proxy is not ready. Reload Polestar and try again.");
    const response = await fetch(`/api/webstore/install?id=${encodeURIComponent(item.id)}`);
    if (!response.ok) {
      let detail = "Chrome Web Store download failed. Try again.";
      try { const data = await response.json(); if (data && data.error) detail = data.error; } catch {}
      throw new Error(detail);
    }
    const installedId = await sapphire.installExtension(await response.arrayBuffer(), `${item.id}.crx`);
    renderExtensionToolbar();
    return installedId;
  },
  onToggle: async (extension) => {
    if (!sapphire) throw new Error("Proxy is not ready. Reload Polestar and try again.");
    await sapphire.setExtensionEnabled(extension.id, !extension.enabled);
    renderExtensionToolbar();
  },
  onUninstall: async (extension) => {
    if (!sapphire) throw new Error("Proxy is not ready. Reload Polestar and try again.");
    await sapphire.uninstallExtension(extension.id);
    renderExtensionToolbar();
  },
  icon: name => {
    const element = document.createElement("i");
    element.dataset.lucide = name;
    return element;
  },
  onRender: renderIcons
});
const robloxButton = document.querySelector("#roblox-button");
if (robloxButton) robloxButton.onclick = () => openBloxPlayer();
const extensionsButton = document.querySelector("#extensions-button");
if (extensionsButton) extensionsButton.onclick = () => openInternal("extensions");
gamesButton.onclick = () => openInternal("cloud");
function switchTab(id) { const previous = activeTabId; if (id === splitTabId) splitTabId = previous; activeTabId = id; const tab = activeTab(); if (!tab) return; if (isWebTab(tab)) lastWebTabId = tab.id; if ((engineReady || settings.proxyEngine === "invisiproxy" || settings.proxyEngine === "dynamo") && tab.restorePending) { tab.restorePending = false; navigateTab(tab, tab.url); return; } if (!tabs.some((item) => item.id === splitTabId)) splitTabId = undefined; elements.frames.classList.toggle("split", Boolean(splitTabId && tab.frame)); elements.startPage.classList.toggle("hidden", !tab.isNewTab); elements.startPage.classList.toggle("blank-tab", Boolean(tab.isNewTab && tab.blank)); tabs.forEach((item) => { item.frame?.element.classList.toggle("active", item.id === id); item.frame?.element.classList.toggle("split-secondary", item.id === splitTabId); }); elements.address.value = tab.isNewTab ? (tab.blank ? "about:blank" : "polestar://newtab") : tab.url; renderTabs(); updateBookmarkButton(); }
function closeTab(id) { const index = tabs.findIndex((tab) => tab.id === id); if (index === -1) return; const [tab] = tabs.splice(index, 1);   if (tab.frame) removeTabFrame(tab); if (activeTabId === id) { const next = tabs[index] || tabs[index - 1] || createTab(); if (next.id !== activeTabId) switchTab(next.id); } switchTab(activeTabId); }
function renderTabs() {
  if (persistTabs) {
    try {
      localStorage.setItem("polestar-tabs", JSON.stringify({
        tabs: tabs.map(({ url, title, isNewTab, gameName }) => ({ url, title, isNewTab, gameName })),
        active: tabs.findIndex(tab => tab.id === activeTabId)
      }));
    } catch {}
  }
  const existing = new Map([...elements.tabs.children].map((node) => [node.dataset.tabId, node]));
  for (const tab of tabs) {
    let button = existing.get(tab.id);
    if (!button) {
      button = document.createElement("button");
      button.className = "tab-item";
      button.classList.add("tab-enter");
      button.addEventListener("animationend", () => button.classList.remove("tab-enter"), { once: true });
      button.dataset.tabId = tab.id;
      button.draggable = true;
        button.innerHTML = '<span class="tab-favicon"></span><span class="tab-title"></span><button type="button" class="tab-audio" draggable="false" hidden aria-label="Mute audio" title="Mute audio"><i data-lucide="volume-2"></i></button><span class="close-tab" aria-label="Close tab"><i data-lucide="x"></i></span>';
      button.onclick = (event) => {
        if (event.target.closest(".tab-audio")) { event.stopPropagation(); toggleTabMute(tab); return; }
        if (event.target.closest(".close-tab")) closeTab(tab.id); else switchTab(tab.id);
      };
      button.oncontextmenu = (event) => { event.preventDefault(); showTabMenu(tab, event.clientX, event.clientY); };
      button.onkeydown = (event) => {
        if (event.key === "Delete") { event.preventDefault(); closeTab(tab.id); }
        if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
          event.preventDefault();
          const index = tabs.indexOf(tab);
          const next = index + (event.key === "ArrowUp" ? -1 : 1);
          if (next < 0 || next >= tabs.length) return;
          [tabs[index], tabs[next]] = [tabs[next], tabs[index]];
          const target = elements.tabs.querySelector(`[data-tab-id="${tabs[next + (next < index ? 1 : -1)]?.id}"]`);
          if (next < index) elements.tabs.insertBefore(button, target);
          else elements.tabs.insertBefore(button, target?.nextSibling || null);
          button.focus();
        }
      };
      button.ondragstart = (event) => { event.dataTransfer.setData("text/plain", tab.id); event.dataTransfer.effectAllowed = "move"; button.classList.add("dragging"); };
      button.ondragend = () => {
        const order = [...elements.tabs.children].map((node) => node.dataset.tabId);
        tabs.sort((first, second) => order.indexOf(first.id) - order.indexOf(second.id));
        button.classList.remove("dragging");
        renderTabs();
      };
      button.ondragover = (event) => {
        event.preventDefault();
        const dragged = elements.tabs.querySelector(".dragging");
        if (!dragged || dragged === button) return;
        const bounds = button.getBoundingClientRect();
        elements.tabs.insertBefore(dragged, event.clientY < bounds.top + bounds.height / 2 ? button : button.nextSibling);
      };
      button.ondrop = (event) => {
        event.preventDefault();
        const order = [...elements.tabs.children].map((node) => node.dataset.tabId);
        tabs.sort((first, second) => order.indexOf(first.id) - order.indexOf(second.id));
      };
      elements.tabs.append(button);
    }
    existing.delete(tab.id);
    button.classList.toggle("active", tab.id === activeTabId);
    button.dataset.newTab = String(Boolean(tab.isNewTab));
    button.querySelector(".tab-title").textContent = tab.title;
    const internal = tab.internal || internalFromUrl(tab.url);
    if (internal && !tab.internal) tab.internal = internal;
    const aiTab = !internal && !tab.isNewTab && labelForUrl(tab.url) === "peekon.top";
    const faviconKey = internal ? "internal:" + internal : (aiTab ? "ai" : tab.isNewTab ? "new" : labelForUrl(tab.url));
    if (button.dataset.favicon !== faviconKey) {
      button.dataset.favicon = faviconKey;
      const favicon = button.querySelector(".tab-favicon");
      if (internal) favicon.innerHTML = internalIconMarkup(internal);
      else if (aiTab) favicon.innerHTML = '<i data-lucide="sparkles"></i>';
      else if (tab.isNewTab) favicon.innerHTML = '<i data-lucide="plus"></i>';
      else {
        const image = document.createElement("img");
        image.crossOrigin = "anonymous";
        image.src = faviconForUrl(tab.url);
        image.alt = "";
        image.onerror = () => {
          if (button.dataset.favicon !== faviconKey) return;
          favicon.innerHTML = '<i data-lucide="globe"></i>';
          renderIcons();
        };
        favicon.replaceChildren(image);
      }
    }
  }
  for (const node of existing.values()) node.remove();
  renderIcons();
}
function isLocalGameUrl(url) {
  try { const parsed = new URL(url); return parsed.origin === location.origin && /^\/(?:seraph|truffled|ugs|ckv)\//.test(parsed.pathname); }
  catch { return false; }
}
function createLocalGameFrame(tab, url) {
  const element = document.createElement("iframe");
  element.dataset.proxyEngine = "local";
  element.className = "local-game-frame";
  element.title = tab.title;
  element.allow = "autoplay; fullscreen; gamepad";
  element.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-pointer-lock allow-presentation");
  element.addEventListener("load", () => {
    element.classList.remove("loading");
    try {
      const title = tab.gameName || element.contentDocument?.title?.trim();
      if (title && title !== tab.title) { tab.title = element.title = title; renderTabs(); }
    } catch {}
  });
  return {
    element,
    go(target) { element.src = target; },
    back() { try { element.contentWindow.history.back(); } catch {} },
    forward() { try { element.contentWindow.history.forward(); } catch {} },
    reload() { element.classList.add("loading"); try { element.contentWindow.location.reload(); } catch { element.src = element.src; } },
    destroy() { element.remove(); }
  };
}
let dynamoReady = null;
function ensureDynamo() {
  if (!dynamoReady) {
    dynamoReady = new Promise((resolve, reject) => {
      if (window.Dynamo) return resolve(window.Dynamo);
      const script = document.createElement("script");
      script.src = "/dynamo/host.js";
      script.onload = () => resolve(window.Dynamo);
      script.onerror = () => reject(new Error("Dynamo could not load."));
      document.head.append(script);
    }).then(async (Dynamo) => {
      if (!Dynamo) throw new Error("Dynamo is not available.");
      const search = `${SEARCH_ENGINES[settings.searchEngine] || SEARCH_ENGINES.duckduckgo}%s`;
      const instance = new Dynamo({ base: "/dynamo/", transport: "auto", search });
      await instance.ready;
      return instance;
    }).catch((error) => { dynamoReady = null; throw error; });
  }
  return dynamoReady;
}
function createDynamoFrame(tab) {
  const element = document.createElement("iframe");
  element.dataset.proxyEngine = "dynamo";
  element.className = "dynamo-frame";
  element.title = tab.title || "Dynamo";
  element.allow = "autoplay; fullscreen; gamepad; clipboard-read; clipboard-write";
  // Dynamo's worker removes isolation headers from proxied pages. A
  // credentialless frame can still load inside Polestar's isolated page.
  element.setAttribute("credentialless", "");
  let destroyed = false;
  let dyFrame = null;
  let detachNavigate = null;
  let navigating = false;
  let pending = /^https?:\/\//i.test(tab.url || "") ? tab.url : "";
  let ready = null;
  const syncTab = () => {
    if (destroyed) return;
    try {
      const url = dyFrame?.url;
      if (url && /^https?:/i.test(url) && url !== tab.url) {
        tab.url = url;
        tab.gameName = null;
        rememberPage(url);
        if (activeTabId === tab.id) syncTabUrlUi(tab);
      }
    } catch {}
    try {
      const title = element.contentDocument?.title?.trim();
      if (title && title !== "about:blank" && title !== tab.title) { tab.title = title; element.title = title; }
    } catch {}
    renderTabs();
  };
  const ensure = () => ready || (ready = ensureDynamo().then((dy) => {
    if (destroyed) return null;
    dyFrame = dy.frame(element);
    detachNavigate = dyFrame.onnavigate?.(() => { element.classList.remove("loading"); syncTab(); });
    syncTab();
    return dyFrame;
  }));
  element.addEventListener("load", () => {
    if (navigating) { navigating = false; element.classList.remove("loading"); }
    syncTab();
  });
  return {
    element,
    go(target) {
      pending = target;
      element.classList.add("loading");
      ensure().then((frame) => {
        if (destroyed || !frame) return;
        navigating = true;
        frame.go(pending);
      }).catch((error) => {
        console.error("Dynamo failed", error);
        if (destroyed) return;
        element.classList.remove("loading");
        toast(error.message || "Dynamo could not start.");
        useFallback(tab);
      });
    },
    back() { try { dyFrame?.back(); } catch {} },
    forward() { try { dyFrame?.forward(); } catch {} },
    reload() { element.classList.add("loading"); try { dyFrame?.reload(); } catch { try { dyFrame?.go(pending); } catch {} } },
    destroy() { destroyed = true; try { detachNavigate?.(); } catch {} element.remove(); }
  };
}
function ensureFrame(tab) {
  if (tab.frame || !engineReady) return;
  const iframe = document.createElement("iframe");
  iframe.title = tab.title;
  iframe.allow = "autoplay; fullscreen; gamepad";
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-pointer-lock allow-presentation");
  iframe.addEventListener("load", () => {
    const doc = iframe.contentDocument;
    if (!doc || doc.URL === "about:blank") return;
    iframe.classList.remove("loading");
    if (tab.muted) applyTabMute(tab);
    const title = tab.gameName || doc.title.trim();
    if (!title || title === tab.title) return;
    tab.title = iframe.title = title;
    const recent = recentPages.find((page) => page.url === tab.url);
    if (settings.recents && recent && recent.title !== title) {
      recent.title = title;
      localStorage.setItem("polestar-recents", JSON.stringify(recentPages));
      if (activeTab()?.isNewTab) renderRecents();
    }
    renderTabs();
  });
  const utils = window.polestarUtils;
  const plugins = sapphire ? [sapphire.createPlugin(Number(tab.id.split("-")[1]))] : [];
  const robloxLaunchPlugin = createRobloxLaunchPlugin(utils, launch => openBloxPlayer(launch));
  if (robloxLaunchPlugin) plugins.push(robloxLaunchPlugin);
  plugins.push(new utils.UrlWatcherPlugin((value) => {
    const url = String(value);
    if (url === tab.url || !/^https?:/i.test(url)) return;
    tab.url = url;
    tab.title = iframe.title = tab.gameName || labelForUrl(url);
    rememberPage(url);
    if (activeTabId === tab.id) {
      elements.address.value = url;
      if (document.activeElement !== pageInput) pageInput.value = addressLabel(tab);
      updateBookmarkButton();
    }
    renderTabs();
  }));
  plugins.push(new utils.CatchEscapedLinksPlugin((url) => {
    if (url.href !== tab.url && /^https?:$/.test(url.protocol)) createTab(url.href);
    return "about:blank";
  }));
  iframe.dataset.proxyEngine = "scramjet";
  tab.frame = controller.createFrame(iframe, { plugins });
  elements.frames.append(iframe);
}
function createInvisiProxyFrame(tab) {
  const element = document.createElement("iframe");
  element.dataset.proxyEngine = "invisiproxy";
  element.className = "invisiproxy-frame";
  element.title = tab.title || "InvisiProxy LTS";
  element.allow = "autoplay; fullscreen; gamepad; clipboard-read; clipboard-write";
  let bridge = null;
  let timer = null;
  let readyTimer = null;
  let destroyed = false;
  let pendingUrl = /^https?:\/\//i.test(tab.url || "") ? tab.url : "";
  let lastSeenUrl = pendingUrl;
  const stateOf = () => { try { return bridge?.state() || null; } catch { return null; } };
  const syncState = () => {
    if (destroyed) return;
    const state = stateOf();
    if (!state) return;
    const loading = Boolean(state.loading);
    element.classList.toggle("loading", loading);
    let changed = false;
    const url = /^https?:\/\//i.test(state.url || "") ? state.url : "";
    if (url && url !== lastSeenUrl) {
      lastSeenUrl = url;
      tab.url = url;
      rememberPage(url);
      changed = true;
    }
    const title = String(state.title || "").trim();
    if (title && title !== "about:blank" && title !== tab.title) {
      tab.title = tab.gameName || title;
      element.title = tab.title;
      changed = true;
    }
    if (changed) {
      renderTabs();
      if (activeTabId === tab.id) syncTabUrlUi(tab);
    }
  };
  const attach = () => {
    if (destroyed || !element.contentWindow) return;
    let candidate = null;
    try { candidate = element.contentWindow.$polestarInvisiProxy; } catch {}
    if (!candidate || candidate === bridge) return;
    let state = null;
    try { state = candidate.state(); } catch {}
    if (!state) return;
    bridge = candidate;
    if (readyTimer) { clearInterval(readyTimer); readyTimer = null; }
    if (pendingUrl && state.url !== pendingUrl) {
      element.classList.add("loading");
      try { bridge.navigate(pendingUrl); } catch {}
    }
    pendingUrl = "";
    if (!timer) timer = setInterval(syncState, 350);
    syncState();
  };
  element.addEventListener("load", () => {
    attach();
    if (!bridge && !readyTimer) {
      let attempts = 0;
      readyTimer = setInterval(() => {
        attach();
        if (bridge || ++attempts > 300) { clearInterval(readyTimer); readyTimer = null; }
      }, 100);
    }
  });
  element.src = pendingUrl ? `${INVISIPROXY_PATH}?url=${encodeURIComponent(pendingUrl)}` : INVISIPROXY_PATH;
  return {
    element,
    go(url) {
      pendingUrl = url;
      element.classList.add("loading");
      if (bridge && stateOf()) {
        pendingUrl = "";
        try { bridge.navigate(url); } catch {}
      }
    },
    back() { try { bridge?.back(); } catch {} },
    forward() { try { bridge?.forward(); } catch {} },
    reload() {
      element.classList.add("loading");
      if (bridge && stateOf()) { try { bridge.reload(); return; } catch {} }
      const target = pendingUrl || tab.url;
      if (target) element.src = `${INVISIPROXY_PATH}?url=${encodeURIComponent(target)}`;
    },
    destroy() {
      destroyed = true;
      if (timer) clearInterval(timer);
      if (readyTimer) clearInterval(readyTimer);
    }
  };
}
function navigateTab(tab, url) {
  if (!url) return;
  if (/^about:blank$/i.test(url.trim())) {
    removeTabFrame(tab);
    tab.url = null;
    tab.internal = null;
    tab.title = "about:blank";
    tab.isNewTab = true;
    tab.blank = true;
    switchTab(tab.id);
    return;
  }
  if (internalFromUrl(url)) {
    const internal = internalFromUrl(url);
    removeTabFrame(tab);
    tab.url = "polestar://" + internal;
    tab.internal = internal;
    tab.title = internalTitle(internal);
    tab.isNewTab = false;
    tab.blank = false;
    switchTab(tab.id);
    return;
  }
  tab.internal = null;
  tab.url = url;
  tab.title = tab.gameName || labelForUrl(url);
  tab.isNewTab = false;
  tab.blank = false;
  rememberPage(url);
  if (isLocalGameUrl(url)) {
    removeTabFrame(tab);
    delete tab.forcedEngine;
    delete tab.uvFallback;
    delete tab.forceBypass;
    tab.proxyEngine = "local";
    tab.frame = createLocalGameFrame(tab, url);
    elements.frames.append(tab.frame.element);
    tab.frame.element.classList.add("loading");
    tab.frame.go(url);
    switchTab(tab.id);
    return;
  }
  // Instagram and Google searches always use PowerMouse; Brave Search uses Ultraviolet.
  // Only undo a forced engine when the tab moves to a URL that does not need it.
  const bypass = tab.forceBypass === url;
  if (bypass) tab.forceBypass = null;
  const forcePowerMouse = !bypass && (isInstagramUrl(url) || (settings.searchEngine === "google" && isGoogleUrl(url)));
  const forceUltraviolet = !bypass && !forcePowerMouse && settings.searchEngine === "brave" && isBraveSearchUrl(url);
  const forced = forcePowerMouse ? "powermouse" : forceUltraviolet ? "ultraviolet" : null;
  if (tab.forcedEngine !== forced) {
    if (tab.forcedEngine === "powermouse" && settings.proxyEngine !== "powermouse") {
      removeTabFrame(tab);
      delete tab.proxyEngine;
    }
    if (tab.forcedEngine === "ultraviolet" && settings.proxyEngine !== "uv") {
      removeTabFrame(tab);
      delete tab.proxyEngine;
    }
    tab.forcedEngine = forced;
  }
  const wantUltraviolet = !forcePowerMouse && (forceUltraviolet || settings.proxyEngine === "uv" || tab.uvFallback);
  const wantPowerMouse = forcePowerMouse || (settings.proxyEngine === "powermouse" && !wantUltraviolet);
  const wantInvisiProxy = !forcePowerMouse && !wantUltraviolet && settings.proxyEngine === "invisiproxy";
  const wantDynamo = !forcePowerMouse && !wantUltraviolet && settings.proxyEngine === "dynamo";
  if (wantDynamo) {
    clearTimeout(tab.fallbackTimer);
    if (!tab.frame || tab.frame.element?.dataset.proxyEngine !== "dynamo") {
      removeTabFrame(tab);
      tab.frame = createDynamoFrame(tab);
      elements.frames.append(tab.frame.element);
    }
    tab.proxyEngine = "dynamo";
    tab.frame.element.classList.add("loading");
    tab.frame.go(url);
    switchTab(tab.id);
    return;
  }
  if (wantPowerMouse) {
    clearTimeout(tab.fallbackTimer);
    if (!powerMouseController) {
      renderTabs();
      void ensurePowerMouse().then(() => { if (tabs.includes(tab) && tab.url === url && !tab.frame) navigateTab(tab, url); }).catch((error) => {
        console.error("PowerMouse failed to start", error);
        toast(error.message || "PowerMouse could not start.");
        if (settings.proxyEngine === "powermouse") showConnectionError(error);
        else { tab.forcedEngine = null; tab.forceBypass = url; navigateTab(tab, url); }
      });
      return;
    }
    if (!tab.frame || tab.frame.element?.dataset.proxyEngine !== "powermouse") {
      removeTabFrame(tab);
      tab.frame = createPowerMouseFrame(tab);
      elements.frames.append(tab.frame.element);
    }
    tab.proxyEngine = "powermouse";
    tab.frame.element.classList.add("loading");
    tab.frame.go(url);
    switchTab(tab.id);
    return;
  }
  if (wantInvisiProxy) {
    clearTimeout(tab.fallbackTimer);
    if (!tab.frame || tab.frame.element?.dataset.proxyEngine !== "invisiproxy") {
      removeTabFrame(tab);
      tab.frame = createInvisiProxyFrame(tab);
      elements.frames.append(tab.frame.element);
    }
    tab.proxyEngine = "invisiproxy";
    tab.frame.element.classList.add("loading");
    tab.frame.go(url);
    switchTab(tab.id);
    return;
  }
  if (!engineReady) {
    elements.startPage.classList.remove("hidden");
    renderTabs();
    return;
  }
  clearTimeout(tab.fallbackTimer);
  const ultraviolet = wantUltraviolet;
  if (ultraviolet) {
    if (!tab.frame || tab.frame.element?.dataset.proxyEngine !== "ultraviolet") {
      removeTabFrame(tab);
      tab.frame = createFallbackFrame(tab, () => { renderTabs(); syncTabUrlUi(tab); });
      elements.frames.append(tab.frame.element);
    }
  } else {
    if (tab.frame?.element?.dataset.proxyEngine === "ultraviolet") removeTabFrame(tab);
    try { ensureFrame(tab); }
    catch (error) { useFallback(tab); return; }
  }
  tab.frame.element.classList.add("loading");
  tab.frame.go(url);
  if (!ultraviolet) {
    const frame = tab.frame;
    frame.element.addEventListener("load", () => {
      try {
        const text = frame.element.contentDocument?.body?.innerText || "";
        if (/^(Internal Service Worker Error:|Polestar could not load this resource|Polestar is reconnecting|Failed to fetch|Internal Server Error)/i.test(text)) useFallback(tab);
      } catch {}
    }, { once: true });
    tab.fallbackTimer = setTimeout(() => {
      if (tabs.includes(tab) && tab.frame === frame && frame.element.classList.contains("loading")) useFallback(tab);
    }, 25000);
  }
  switchTab(tab.id);
}
function removeTabFrame(tab) {
  clearTimeout(tab.fallbackTimer);
  if (tab.frame) {
    tab.frame.element?.remove();
    tab.frame.destroy?.();
    const index = controller?.frames.indexOf(tab.frame) ?? -1;
    if (index >= 0) controller.frames.splice(index, 1);
  }
  tab.frame = null;
}
function syncTabUrlUi(tab) {
  if (activeTabId !== tab.id) return;
  elements.address.value = tab.isNewTab ? (tab.blank ? "about:blank" : "polestar://newtab") : tab.url;
  if (document.activeElement !== pageInput) pageInput.value = addressLabel(tab);
  updateBookmarkButton();
}
function switchProxyEngine() {
  const active = activeTabId;
  splitTabId = undefined;
  for (const tab of tabs) {
    if (tab.isNewTab || !tab.url) continue;
    if (!/^https?:\/\//i.test(tab.url)) continue;
    removeTabFrame(tab);
    delete tab.proxyEngine;
    delete tab.forcedEngine;
    delete tab.forceBypass;
    delete tab.uvFallback;
    tab.internal = null;
    navigateTab(tab, tab.url);
  }
  if (active && tabs.some((tab) => tab.id === active)) switchTab(active);
}
function useFallback(tab) {
  if (!tabs.includes(tab) || settings.proxyEngine === "uv" || tab.uvFallback) return;
  if (tab.forcedEngine) { tab.forceBypass = tab.url; tab.forcedEngine = null; }
  removeTabFrame(tab);
  tab.proxyEngine = "ultraviolet";
  tab.uvFallback = true;
  toast("Retrying this tab with Ultraviolet. Extensions are available in Scramjet tabs only.");
  navigateTab(tab, tab.url);
}
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.data?.type !== "polestar-powermouse-fallback") return;
  const tab = tabs.find((item) => item.frame?.element?.contentWindow === event.source);
  if (tab) useFallback(tab);
});
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || !event.data || typeof event.data !== "object") return;
  if (event.data.type === "blox-open-login") openRobloxLoginTab();
});
function navigateActive(value) {
  const url = resolveInput(value);
  const tab = tabs.find((item) => item.id === activeTabId);
  if (!url || !tab) return;
  tab.gameName = null;
  sound.play("navigate");
  navigateTab(tab, url);
}
function activeFrameAction(action) { const tab = tabs.find((item) => item.id === activeTabId); if (tab?.frame && typeof tab.frame[action] === "function") tab.frame[action](); }
function toggleBookmark() { const tab = activeTab(); if (!canFavoriteTab(tab)) { if (tab) toast("System pages can't be favorited."); return; } const index = bookmarks.findIndex((bookmark) => bookmark.url === tab.url); if (index >= 0) bookmarks.splice(index, 1); else bookmarks.unshift({ url: tab.url, title: tab.title }); localStorage.setItem("polestar-bookmarks", JSON.stringify(bookmarks)); renderBookmarks(); updateBookmarkButton(); }
function forEachFrameDocument(tab, visit) {
  const seen = new Set();
  let blocked = false;
  const walk = (doc) => {
    if (!doc || seen.has(doc)) return;
    seen.add(doc);
    try { visit(doc); } catch { blocked = true; }
    try {
      for (const frame of doc.querySelectorAll("iframe")) {
        let child = null;
        try { child = frame.contentDocument; } catch { blocked = true; }
        if (child) walk(child);
      }
    } catch { blocked = true; }
  };
  try { walk(tab.frame?.element?.contentDocument); } catch { blocked = true; }
  return blocked;
}
function applyTabMute(tab, { quiet = false } = {}) {
  if (!tab.frame) return;
  const blocked = forEachFrameDocument(tab, (doc) => {
    doc.querySelectorAll("audio,video").forEach((media) => { media.muted = Boolean(tab.muted); });
  });
  if (blocked && !quiet) toast("This page does not allow Polestar to mute its media.");
}
function mediaPlayingInTab(tab) {
  let playing = false;
  forEachFrameDocument(tab, (doc) => {
    if (playing) return;
    for (const media of doc.querySelectorAll("audio,video")) {
      if (!media.paused && !media.ended && media.readyState > 2) { playing = true; return; }
    }
  });
  return playing;
}
function toggleTabMute(tab) {
  tab.muted = !tab.muted;
  applyTabMute(tab);
  updateTabAudioButtons();
}
let audioButtonsPending = false;
function updateTabAudioButtons() {
  let changed = false;
  for (const tab of tabs) {
    const button = elements.tabs.querySelector(`[data-tab-id="${tab.id}"] .tab-audio`);
    if (!button) continue;
    const playing = mediaPlayingInTab(tab);
    if (playing !== Boolean(tab.audioPlaying)) {
      tab.audioPlaying = playing;
      button.hidden = !playing;
      changed = true;
    }
    if (playing && tab.muted) applyTabMute(tab, { quiet: true });
    const muted = Boolean(tab.muted);
    if (button.dataset.state !== `${playing ? "on" : "off"}:${muted ? "muted" : "live"}`) {
      button.dataset.state = `${playing ? "on" : "off"}:${muted ? "muted" : "live"}`;
      button.innerHTML = `<i data-lucide="${muted ? "volume-off" : "volume-2"}"></i>`;
      button.classList.toggle("muted", muted);
      button.setAttribute("aria-label", muted ? "Unmute audio" : "Mute audio");
      button.title = muted ? "Unmute audio" : "Mute audio";
      if (playing) changed = true;
    }
  }
  if (changed && !audioButtonsPending) {
    audioButtonsPending = true;
    requestAnimationFrame(() => { audioButtonsPending = false; renderIcons(); });
  }
}
let tabMenu;
function closeTabMenu() { tabMenu?.remove(); tabMenu = null; }
function showTabMenu(tab, x, y) {
  closeTabMenu();
  const menu = document.createElement("div");
  menu.className = "tab-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Tab options");
  const head = document.createElement("div");
  head.className = "context-menu-head";
  const favicon = document.createElement("span");
  favicon.className = "context-menu-favicon";
  const internal = tab.internal || internalFromUrl(tab.url);
  if (internal) favicon.innerHTML = internalIconMarkup(internal);
  else if (tab.isNewTab) favicon.innerHTML = '<i data-lucide="plus"></i>';
  else {
    const image = document.createElement("img");
    image.src = faviconForUrl(tab.url);
    image.alt = "";
    image.onerror = () => { favicon.innerHTML = '<i data-lucide="globe"></i>'; renderIcons(); };
    favicon.append(image);
  }
  const meta = document.createElement("span");
  meta.className = "context-menu-meta";
  const title = document.createElement("strong");
  title.textContent = tab.title || "New Tab";
  const sub = document.createElement("small");
  sub.textContent = internal ? "Polestar page" : tab.isNewTab ? "New tab" : labelForUrl(tab.url);
  meta.append(title, sub);
  head.append(favicon, meta);
  menu.append(head);
  const add = (icon, label, action, options = {}) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    if (options.danger) button.classList.add("danger");
    if (options.disabled) button.disabled = true;
    const iconHolder = document.createElement("span");
    iconHolder.className = "context-menu-icon";
    iconHolder.innerHTML = `<i data-lucide="${icon}"></i>`;
    const text = document.createElement("span");
    text.className = "context-menu-label";
    text.textContent = label;
    button.append(iconHolder, text);
    button.onclick = () => { closeTabMenu(); action(); };
    menu.append(button);
  };
  const divider = () => { const line = document.createElement("div"); line.className = "context-menu-divider"; menu.append(line); };
  add("rotate-cw", "Reload tab", () => tab.frame?.reload(), { disabled: tab.isNewTab || !tab.url });
  add("copy", "Duplicate tab", () => createTab(tab.url), { disabled: tab.isNewTab || !tab.url || Boolean(internal) });
  add(tab.muted ? "volume-off" : "volume-2", tab.muted ? "Unmute tab" : "Mute tab", () => toggleTabMute(tab));
  divider();
  if (canFavoriteTab(tab)) {
    const saved = bookmarks.some((item) => item.url === tab.url);
    add("star", saved ? "Remove favorite" : "Favorite page", () => { switchTab(tab.id); toggleBookmark(); });
  }
  if (tabs.length > 1) {
    divider();
    add("x", "Close other tabs", () => { for (const other of [...tabs]) if (other.id !== tab.id) closeTab(other.id); });
    add("x", "Close tab", () => closeTab(tab.id), { danger: true });
  } else {
    divider();
    add("x", "Close tab", () => closeTab(tab.id), { danger: true });
  }
  menu.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll("button:not(:disabled)")];
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  });
  document.body.append(menu);
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
  tabMenu = menu;
  renderIcons();
  menu.querySelector("button:not(:disabled)")?.focus();
}
document.addEventListener("pointerdown", (event) => { if (tabMenu && !tabMenu.contains(event.target)) closeTabMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeTabMenu(); });
function toggleSplitScreen() { if (splitTabId) { splitTabId = undefined; } else { const other = tabs.find((tab) => tab.frame && tab.id !== activeTabId); if (!other || !activeTab()?.frame) return toast("Open two websites, then choose split view."); splitTabId = other.id; } switchTab(activeTabId); }
async function toggleFullscreen() { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { toast("Fullscreen is unavailable in this browser."); } }
let savingSettings = false;
async function applySettings() { if (savingSettings) return; const next = { ...settings, transport: document.querySelector("#proxy-transport").value, proxyEngine: document.querySelector("#proxy-engine").value || "scramjet", searchEngine: elements.searchEngine.value, wispUrl: elements.wispUrl.value.trim() || DEFAULT_SETTINGS.wispUrl, cloakPreset: elements.cloakPreset?.value || "off", cloak: (elements.cloakPreset?.value || "off") !== "off", theme: document.querySelector("input[name=theme]:checked").value, glass: elements.glass.checked, reducedMotion: elements.motion.checked, recents: elements.recentsToggle.checked,
  suggestions: document.querySelector("#suggestions-toggle").checked, compactTabs: document.querySelector("#compact-tabs-toggle").checked, showClock: document.querySelector("#clock-toggle").checked,
  restoreTabs: document.querySelector("#restore-tabs-toggle").checked, startShortcuts: document.querySelector("#start-shortcuts-toggle").checked, cloudDensity: document.querySelector("#cloud-density").value, blankNewTab: elements.blankTabs.checked };
  savingSettings = true;
  try {
    if (engineInitialization) await engineInitialization;
    next.wispUrl = normalizeWispUrl(next.wispUrl);
    const engineChanged = next.proxyEngine !== settings.proxyEngine;
    const changed = next.transport !== settings.transport || next.wispUrl !== settings.wispUrl;
    if (engineReady && changed) {
      await probeWisp(next.wispUrl);
      const transport = await createTransport(next);
      controller.setTransport(transport);
      await connectFallback(transport);
      proxyTransport = transport;
      if (powerMouseController) {
        try { await powerMouseController.setTransport(powerMouseTransport(next.wispUrl, next.transport)); }
        catch (error) { console.error("PowerMouse transport update failed", error); toast(error.message || "PowerMouse could not change transport."); }
      }
      tabs.forEach((tab) => tab.frame?.reload());
    }
    if (next.proxyEngine === "powermouse" && engineReady && !powerMouseController) {
      try { await ensurePowerMouse(next.wispUrl, next.transport); }
      catch (error) {
        console.error("PowerMouse could not start", error);
        toast(error.message || "PowerMouse could not start. Your previous settings are unchanged.");
        const picker = document.querySelector("#proxy-engine");
        if (picker) picker.value = settings.proxyEngine;
        renderSettingsProxyEngine();
        return;
      }
    }
    settings = next;
    localStorage.setItem("polestar-settings", JSON.stringify(settings)); updateDocumentCloak(); renderCloakPresets(); applyAppearance(); setStartPlaceholder(); renderRecents(); renderEnginePicker(); renderToolbarEngine(); renderSettingsProxyEngine(); renderSettingsTransport(); if (elements.settings.open) elements.settings.close();
    if (engineChanged) {
      updateStatus(engineReady);
      switchProxyEngine();
      sound.play("success");
      toast(`${engineName()} is now the proxy engine.`);
    }
    if (!engineReady) await initializeEngine();
  } catch (error) {
    toast(error.message || "Could not switch transport. Your previous settings are unchanged.");
    showConnectionError(error);
    console.error("Polestar transport switch failed", error);
  } finally { savingSettings = false; }
}
function populateSettings() { document.querySelector("#proxy-transport").value = settings.transport; document.querySelector("#proxy-engine").value = settings.proxyEngine || "scramjet"; elements.searchEngine.value = settings.searchEngine; elements.wispUrl.value = settings.wispUrl; if (elements.cloakPreset) elements.cloakPreset.value = cloakPresetKey(); renderCloakPresets(); elements.glass.checked = settings.glass; elements.motion.checked = settings.reducedMotion; elements.recentsToggle.checked = settings.recents; document.querySelector(`input[name=theme][value=${settings.theme}]`).checked = true; renderSettingsTransport(); renderSettingsProxyEngine(); }
function renderCloakPresets() {
  const container = elements.cloakPresets;
  if (!container) return;
  const current = elements.cloakPreset?.value || cloakPresetKey();
  container.replaceChildren();
  for (const [key, preset] of Object.entries(CLOAK_PRESETS)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cloak-preset";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(key === current));
    button.dataset.preset = key;
    const icon = document.createElement("span");
    icon.className = "cloak-preset-icon";
    if (preset.icon) {
      const image = document.createElement("img");
      image.src = preset.icon;
      image.alt = "";
      icon.append(image);
    } else icon.innerHTML = `<i data-lucide="${preset.lucide || "eye-off"}"></i>`;
    const label = document.createElement("span");
    label.className = "cloak-preset-name";
    label.textContent = preset.name;
    button.append(icon, label);
    button.onclick = () => {
      if (elements.cloakPreset) elements.cloakPreset.value = key;
      renderCloakPresets();
      applyCloak(key);
      elements.cloakPreset?.dispatchEvent(new Event("change", { bubbles: true }));
    };
    container.append(button);
  }
  renderIcons();
}
function populateExtraSettings() {
  document.querySelector("#restore-tabs-toggle").checked = settings.restoreTabs;
  document.querySelector("#start-shortcuts-toggle").checked = settings.startShortcuts;
  document.querySelector("#cloud-density").value = settings.cloudDensity;
  document.querySelector("#suggestions-toggle").checked = settings.suggestions;
  document.querySelector("#compact-tabs-toggle").checked = settings.compactTabs;
  document.querySelector("#clock-toggle").checked = settings.showClock;
  elements.blankTabs.checked = Boolean(settings.blankNewTab);
}
async function clearBrowserCache() {
  try {
    if ("caches" in window) await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
    sessionStorage.clear();
    toast("Cache cleared.");
  } catch { toast("Could not clear the cache."); }
}
async function clearAllBrowserData() {
  if (!confirm("Clear all Polestar data? This removes settings, favorites, tabs, recent pages and cache.")) return;
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
  try { if ("caches" in window) await Promise.all((await caches.keys()).map((key) => caches.delete(key))); } catch {}
  try { if (indexedDB.databases) { for (const database of await indexedDB.databases()) if (database.name) indexedDB.deleteDatabase(database.name); } } catch {}
  try { for (const registration of await navigator.serviceWorker?.getRegistrations?.() || []) await registration.unregister(); } catch {}
  location.reload();
}

elements.addressForm.addEventListener("submit", (event) => { event.preventDefault(); navigateActive(elements.address.value); });
elements.startSearchForm.addEventListener("submit", (event) => { event.preventDefault(); navigateActive(elements.startSearch.value); elements.startSearch.value = ""; });
elements.newTab.addEventListener("click", () => createTab()); elements.back.addEventListener("click", () => activeFrameAction("back")); elements.forward.addEventListener("click", () => activeFrameAction("forward")); elements.reload.addEventListener("click", () => activeFrameAction("reload")); elements.bookmarkPage.addEventListener("click", toggleBookmark); elements.splitButton.addEventListener("click", toggleSplitScreen); elements.fullscreenButton.addEventListener("click", toggleFullscreen); elements.sidebarToggle.addEventListener("click", () => toggleSidebar());
document.querySelectorAll("[data-url]").forEach((button) => button.addEventListener("click", () => navigateActive(button.dataset.url)));
elements.settingsButton.addEventListener("click", () => { populateSettings(); elements.settings.showModal(); }); elements.settingsForm.addEventListener("submit", (event) => { if (event.submitter?.id === "save-settings") { event.preventDefault(); applySettings(); } }); document.querySelectorAll(".settings-tab").forEach((tab) => tab.addEventListener("click", () => { document.querySelectorAll(".settings-tab,.settings-pane").forEach((item) => item.classList.toggle("active", item.dataset.pane === tab.dataset.pane)); }));
elements.clearRecents.addEventListener("click", () => { recentPages = []; localStorage.removeItem("polestar-recents"); renderRecents(); });
elements.clearCache.addEventListener("click", () => { void clearBrowserCache(); });
elements.clearAllData.addEventListener("click", () => { void clearAllBrowserData(); });
document.addEventListener("fullscreenchange", () => { const icon = elements.fullscreenButton.querySelector("svg"); if (icon) { icon.outerHTML = `<i data-lucide="${document.fullscreenElement ? "minimize" : "maximize"}"></i>`; renderIcons(); } });
window.addEventListener("keydown", (event) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "t") { event.preventDefault(); createTab(); } });

function toast(message) {
  document.querySelector(".toast")?.remove();
  const notice = document.createElement("div");
  notice.className = "toast";
  notice.setAttribute("role", "status");
  notice.textContent = message;
  sound.play(/could not|fail|unavailable|can't|cannot|blocked|timed out/i.test(message) ? "error" : "notify");
  document.body.append(notice);
  setTimeout(() => notice.remove(), 4000);
}
let connectionGeneration = 0;
async function checkWisp() {
  const generation = ++connectionGeneration;
  try {
    await probeWisp(normalizeWispUrl(settings.wispUrl));
    if (generation === connectionGeneration) updateStatus(engineReady);
  } catch (error) { if (generation === connectionGeneration) showConnectionError(error); }
}
elements.settings.addEventListener("close", () => { applyAppearance(); if (engineReady) checkWisp(); });
elements.settings.addEventListener("close", () => {
  if (!savingSettings) void applySettings();
});
document.querySelector("#retry-connection").addEventListener("click", async () => {
  if (!engineReady) await initializeEngine();
  else await checkWisp();
});
document.querySelector("#use-hosted-wisp").addEventListener("click", () => { elements.wispUrl.value = normalizeWispUrl(""); });
window.addEventListener("online", () => engineReady ? checkWisp() : initializeEngine());

document.querySelectorAll("[data-url]").forEach((button) => {
  const holder = button.querySelector(".brand,.quick-icon,.bookmark-icon");
  if (!holder) return;
  const image = document.createElement("img");
  image.alt = "";
  image.src = faviconForUrl(button.dataset.url);
  image.addEventListener("error", () => { holder.innerHTML = '<i data-lucide="globe"></i>'; renderIcons(); });
  holder.replaceChildren(image);
});
document.querySelectorAll("button[title]").forEach((button) => button.setAttribute("aria-label", button.title));
document.querySelectorAll("input[name=theme]").forEach((radio) => radio.addEventListener("change", () => { document.body.dataset.theme = radio.value; }));
elements.settings.addEventListener("close", applyAppearance);
elements.wispUrl.addEventListener("input", () => elements.wispUrl.setCustomValidity(/^wss?:\/\//.test(elements.wispUrl.value) ? "" : "Enter a ws:// or wss:// address."));
const divider = document.createElement("div");
divider.className = "split-divider";
divider.setAttribute("role", "separator");
divider.setAttribute("aria-label", "Resize split view");
divider.tabIndex = 0;
elements.frames.append(divider);
divider.addEventListener("pointerdown", (event) => { divider.setPointerCapture(event.pointerId); elements.frames.classList.add("resizing"); });
divider.addEventListener("pointermove", (event) => { if (!divider.hasPointerCapture(event.pointerId)) return; const bounds = elements.frames.getBoundingClientRect(); elements.frames.style.setProperty("--split-width", `${Math.min(75, Math.max(25, (event.clientX - bounds.left) / bounds.width * 100))}%`); });
divider.addEventListener("pointerup", () => elements.frames.classList.remove("resizing"));
divider.addEventListener("lostpointercapture", () => elements.frames.classList.remove("resizing"));
divider.addEventListener("keydown", (event) => { if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return; event.preventDefault(); const width = parseFloat(elements.frames.style.getPropertyValue("--split-width")) || 50; elements.frames.style.setProperty("--split-width", `${Math.max(25, Math.min(75, width + (event.key === "ArrowLeft" ? -5 : 5)))}%`); });
updateClock(); setInterval(updateClock, 1000); updateDocumentCloak(); applyAppearance(); setStartPlaceholder(); renderRecents(); renderBookmarks(); renderIcons();
initBackground(elements.startPage);
const savedTabs = readStored("polestar-tabs", null);
if (settings.restoreTabs && Array.isArray(savedTabs?.tabs) && savedTabs.tabs.length) {
  for (const saved of savedTabs.tabs.slice(0, 50)) {
    if (!saved || (!saved.isNewTab && !/^https?:\/\//i.test(saved.url || "") && !["polestar://cloud", "polestar://settings", "polestar://roblox", "polestar://kyro", "polestar://games", "polestar://ai", "polestar://extensions"].includes(saved.url))) continue;
    const restoredInternal = internalFromUrl(saved.url);
    const restoredUrl = restoredInternal ? "polestar://" + restoredInternal : saved.url;
    tabs.push({ id: `tab-${++tabCount}`, url: restoredUrl, title: restoredInternal ? internalTitle(restoredInternal) : saved.isNewTab ? "New Tab" : (saved.title || "New Tab"), internal: restoredInternal, gameName: typeof saved.gameName === "string" ? saved.gameName : null, isNewTab: restoredInternal ? false : Boolean(saved.isNewTab), frame: null });
  }
}
if (tabs.length) switchTab((tabs[savedTabs.active] || tabs[0]).id);
else createTab();
persistTabs = true;
renderTabs();
async function bootPreload() {
  const iconNames = [...new Set([...Object.values(tablerNames), "cloud", "heart"])];
  const images = ["/polestar-logo.png", "/polestar-logo.svg", "/ottaplay-logo.png", "/dynamo-logo.png", "/google-logo.svg", "/duckduckgo-logo.svg", "/brave-logo.svg", "/bing-logo.svg", "/startpage-logo.svg", "/openai-logo.svg", "/anthropic-logo.svg", "/mistral-logo.svg", "/deepseek-logo.svg", "/scramjet-logo.png", "/uv-logo.png", "/invisiproxy-logo.png", "/powermouse-logo.png", "/roblox-logo.png", "/wasmrip-logo.svg", "/gmshelf-logo.svg", "/ottaplay-logo.png", "/ublock-icon.png", "/astra-logo.png", "/cloak/classroom.png", "/cloak/docs.png", "/cloak/canvas.png", "/cloak/quizlet.png", "/cloak/coursera.png", "/fonts/polestar-fonts.css", "/fonts/geist/Geist-Regular.woff2", "/fonts/geist/Geist-SemiBold.woff2", "/fonts/outfit/Outfit-latin.woff2", "/fonts/google-sans/GoogleSans-latin.woff2"];
  const favicons = [];
  const addFavicon = (url) => { if (/^https?:\/\//i.test(url || "")) favicons.push(faviconForUrl(url)); };
  bookmarks.forEach((item) => addFavicon(item.url));
  recentPages.forEach((page) => addFavicon(page.url));
  for (const key of ["polestar-pinned"]) {
    const items = readStored(key, []);
    if (Array.isArray(items)) items.forEach((item) => addFavicon(item?.url));
  }
  ["https://tiktok.com/", "https://discord.com/app", "https://youtube.com/", "https://google.com/"].forEach(addFavicon);
  boot.status("loading icons and images");
  try {
    const texts = await warmAssets({
      icons: iconNames, images,
      onProgress: (done, total) => boot.progress(done, total)
    });
    iconNames.forEach((name) => { const svg = texts.get(`/tabler/${name}.svg`); if (svg) iconCache.set(name, Promise.resolve(svg)); });
    if (favicons.length) void warmAssets({ favicons: [...new Set(favicons)] });
  } catch (error) { console.warn("Polestar asset preload skipped", error); }
  bootPreloadDone = true;
  if (!bootEngineDone) boot.status("starting your browser");
  finishBootIfReady();
}
void bootPreload();
initializeEngine();
if (settings.blankNewTab) startBlankLaunch();
const moreButton = document.querySelector("#more-button");
const shortcutGroups = [
  { key: "polestar-pinned", container: document.querySelector(".pinned-apps"), title: "Pinned shortcuts" }
];
shortcutGroups.forEach((group) => {
  const defaults = [...group.container.querySelectorAll("[data-url]")].map((button) => ({ title: button.title || button.textContent.trim(), url: button.dataset.url }));
  group.items = readStored(group.key, defaults);
  renderShortcuts(group);
});
function renderShortcuts(group) {
  group.container.replaceChildren();
  group.items.forEach((item) => {
    const button = document.createElement("button");
    button.className = "app-tile";
    button.title = item.title;
    button.setAttribute("aria-label", item.title);
    const image = document.createElement("img");
    image.crossOrigin = "anonymous";
    image.src = faviconForUrl(item.url);
    image.alt = "";
    image.addEventListener("error", () => { image.replaceWith(Object.assign(document.createElement("span"), { textContent: "✦" })); });
    button.append(image);
    button.addEventListener("click", () => navigateActive(item.url));
    const wrapper = document.createElement("div");
    wrapper.className = "pin-wrap";
    const remove = document.createElement("button");
    remove.className = "pin-remove";
    remove.type = "button";
    remove.innerHTML = '<i data-lucide="x"></i>';
    remove.setAttribute("aria-label", `Remove ${item.title}`);
    remove.onclick = () => {
      group.items = group.items.filter((entry) => entry !== item);
      localStorage.setItem(group.key, JSON.stringify(group.items));
      renderShortcuts(group);
    };
    wrapper.append(button, remove);
    group.container.append(wrapper);
  });
  const add = document.createElement("button");
  add.className = "app-tile add-tile";
  add.title = "Add shortcut";
  add.setAttribute("aria-label", add.title);
  add.innerHTML = '<i data-lucide="plus"></i>';
  add.addEventListener("click", () => document.querySelector("#add-pin-modal").showModal());
  group.container.append(add);
  renderIcons();
}
const moreMenu = document.querySelector("#more-menu");
function closeMoreMenu(restoreFocus = false) {
  moreMenu.hidden = true;
  moreButton.setAttribute("aria-expanded", "false");
  if (restoreFocus) moreButton.focus();
}
moreButton.addEventListener("click", () => {
  moreMenu.hidden = !moreMenu.hidden;
  moreButton.setAttribute("aria-expanded", String(!moreMenu.hidden));
});
moreMenu.addEventListener("click", (event) => {
  if (event.target.closest("button")) closeMoreMenu(true);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".more-controls")) closeMoreMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !moreMenu.hidden) closeMoreMenu(true);
});
document.addEventListener("focusin", (event) => {
  if (!event.target.closest(".more-controls")) closeMoreMenu();
});

const engineButton = document.querySelector("#engine-button");
const soundToggle = document.querySelector("#sound-toggle");
elements.settingsButton.addEventListener("click", () => { soundToggle.checked = soundEnabled; });
elements.settings.addEventListener("close", () => {
  soundEnabled = soundToggle.checked;
  localStorage.setItem("polestar-sounds", JSON.stringify(soundEnabled));
});
// Sounds play everywhere: capture clicks so buttons that stop propagation still make a sound.
document.addEventListener("click", (event) => {
  const target = event.target.closest?.("button, .theme-card, .tab-item, [role=button], [data-url], .cloud-play, .settings-engine-option");
  if (!target) return;
  if (target.closest(".close-tab, .remove-link, .danger-button")) return sound.play("close");
  if (target.closest(".tab-item, .new-tab-row button")) return sound.play("tab");
  if (target.closest(".cloud-play, .primary-button, .settings-trigger, .ai-trigger, .setup-start, .setup-next")) return sound.play("press");
  if (target.closest(".theme-card, .setup-engine")) return sound.play("tap");
  sound.play("click");
}, true);
document.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.matches("input[type=checkbox]")) sound.play(target.checked ? "toggleOn" : "toggleOff");
  else if (target.matches("select")) sound.play("tap");
  else if (target.matches("input[type=radio]") && !target.closest(".theme-card")) sound.play("tap");
}, true);
const startPage = document.querySelector("#start-page");
startPage.addEventListener("pointermove", (event) => {
  const bounds = startPage.getBoundingClientRect();
  startPage.style.setProperty("--cursor-x", `${event.clientX - bounds.left}px`);
  startPage.style.setProperty("--cursor-y", `${event.clientY - bounds.top}px`);
  startPage.classList.add("cursor-active");
});
startPage.addEventListener("pointerleave", () => startPage.classList.remove("cursor-active"));
function isExtensionSetupUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    if (/(?:^|\.)welcome\.adguard\.com$/.test(host)) return true;
    if (/(?:^|\.)adguard\.com$/.test(host) && /(?:welcome|install|setup|onboarding|thankyou|download-extension)/i.test(host + path)) return true;
    if (/(?:^|\/)(?:welcome|onboarding|install|setup|first[-_]?run|post[-_]?install)(?:[.\/?#_-]|$)/i.test(path)) return true;
    return false;
  } catch { return false; }
}
async function initializeSapphire() {
  const { Sapphire } = await import("./sapphire.js");
  const findTab = (id) => tabs.find((tab) => Number(tab.id.split("-")[1]) === id);
  const info = (tab) => tab ? { id: Number(tab.id.split("-")[1]), windowId: 1, url: tab.url || "polestar://newtab", title: tab.title, active: tab.id === activeTabId } : null;
  sapphire = new Sapphire({ controller, host: {
    getTabId: (win) => info(tabs.find((tab) => tab.frame?.element?.contentWindow === win))?.id ?? null,
    getTab: (id) => info(findTab(id)),
    getAllTabs: () => tabs.map(info),
    getActiveTabId: () => info(activeTab())?.id ?? null,
    getTabWindow: (id) => findTab(id)?.frame?.element?.contentWindow ?? null,
    navigateTab: (id, url) => {
      const resolved = sapphire.resolveUrl(url);
      if (/^chrome-extension:/i.test(resolved) || isExtensionSetupUrl(resolved)) return;
      if (id === null) createTab(resolved); else { const tab = findTab(id); if (tab) navigateTab(tab, resolved); }
    },
    createTab: (url, options) => {
      const resolved = sapphire.resolveUrl(url);
      if (/^chrome-extension:/i.test(resolved) || isExtensionSetupUrl(resolved)) return null;
      const tab = createTab(resolved);
      return info(tab).id;
    },
    closeTab: (id) => { const tab = findTab(id); if (tab) closeTab(tab.id); },
    activateTab: (id) => { if (agentTabLock) return; const tab = findTab(id); if (tab) switchTab(tab.id); },
    reloadTab: (id) => findTab(id)?.frame?.reload(),
    goBack: (id) => findTab(id)?.frame?.back(),
    goForward: (id) => findTab(id)?.frame?.forward(),
    openPopup: (id, tabId) => { void showExtensionPopup(id, tabId); return true; },
    closePopup: () => closeExtensionPopup(),
    openSidePanel: (id, path, tabId) => { void showExtensionSidePanel(id, path, tabId); return true; },
    requestPermissions: () => false
  }});
  await sapphire.init();
  for (const extension of sapphire.getInstalledExtensions()) {
    if (/^adguard\b/i.test(extension.name || "")) {
      await sapphire.uninstallExtension(extension.id);
    }
  }
  sapphire.onChange(() => { renderExtensionToolbar(); updateCatalogInstallButton(); extensions.refresh(); });
  renderExtensionToolbar();
  updateCatalogInstallButton();
  extensions.refresh();
  void installDefaultExtensions();
}
document.querySelector("#open-web-store").addEventListener("click", () => { document.querySelector("#more-menu").hidden = true; openInternal("extensions"); });
const engineMenu = document.querySelector("#engine-menu");
const engineLabels = { duckduckgo: ["DuckDuckGo", "duckduckgo.com"], google: ["Google", "google.com"], brave: ["Brave", "brave.com"], bing: ["Bing", "bing.com"], startpage: ["Startpage", "startpage.com"] };
function renderSettingsEngines() {
  const container = document.querySelector("#settings-engine-options");
  container.replaceChildren();
  const selected = engineLabels[elements.searchEngine.value] || engineLabels.duckduckgo;
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "settings-engine-trigger";
  trigger.setAttribute("aria-expanded", "false");
  trigger.innerHTML = `${engineLogo(elements.searchEngine.value)}<span>${selected[0]}</span><i data-lucide="chevron-down"></i>`;
  const options = document.createElement("div");
  options.className = "settings-engine-menu";
  options.hidden = true;
  trigger.onclick = () => {
    options.hidden = !options.hidden;
    trigger.setAttribute("aria-expanded", String(!options.hidden));
  };
  for (const [key, [name]] of Object.entries(engineLabels)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "settings-engine-option";
    button.setAttribute("aria-pressed", String(elements.searchEngine.value === key));
    button.innerHTML = engineLogo(key);
    button.append(document.createTextNode(name));
    button.onclick = () => {
      elements.searchEngine.value = key;
      renderSettingsEngines();
      elements.searchEngine.dispatchEvent(new Event("change", { bubbles: true }));
    };
    options.append(button);
  }
  container.append(trigger, options);
  renderIcons();
}
const PROXY_ENGINES = [["scramjet", "Scramjet"], ["uv", "Ultraviolet (UV)"], ["invisiproxy", "InvisiProxy LTS"], ["powermouse", "PowerMouse"], ["dynamo", "Dynamo (experimental)"]];
function renderSettingsProxyEngine() {
  const container = document.querySelector("#proxy-engine-options");
  const select = document.querySelector("#proxy-engine");
  if (!container || !select) return;
  container.replaceChildren();
  const current = select.value || "scramjet";
  const entry = PROXY_ENGINES.find(([key]) => key === current) || PROXY_ENGINES[0];
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "settings-engine-trigger";
  trigger.setAttribute("aria-expanded", "false");
  trigger.innerHTML = `${proxyEngineLogo(entry[0])}<span>${entry[1]}</span><i data-lucide="chevron-down"></i>`;
  const options = document.createElement("div");
  options.className = "settings-engine-menu";
  options.hidden = true;
  trigger.onclick = () => { options.hidden = !options.hidden; trigger.setAttribute("aria-expanded", String(!options.hidden)); };
  for (const [key, name] of PROXY_ENGINES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "settings-engine-option";
    button.setAttribute("aria-pressed", String(current === key));
    button.innerHTML = proxyEngineLogo(key);
    button.append(document.createTextNode(name));
    button.onclick = () => {
      options.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (select.value === key) return;
      select.value = key;
      renderSettingsProxyEngine();
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    options.append(button);
  }
  container.append(trigger, options);
  renderIcons();
}
const TRANSPORTS = [["libcurl", "Libcurl"], ["epoxy", "Epoxy"]];
function renderSettingsTransport() {
  const container = document.querySelector("#proxy-transport-options");
  const select = document.querySelector("#proxy-transport");
  if (!container || !select) return;
  container.replaceChildren();
  const current = select.value || "libcurl";
  const entry = TRANSPORTS.find(([key]) => key === current) || TRANSPORTS[0];
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "settings-engine-trigger";
  trigger.setAttribute("aria-expanded", "false");
  trigger.innerHTML = `<span>${entry[1]}</span><i data-lucide="chevron-down"></i>`;
  const options = document.createElement("div");
  options.className = "settings-engine-menu";
  options.hidden = true;
  trigger.onclick = () => { options.hidden = !options.hidden; trigger.setAttribute("aria-expanded", String(!options.hidden)); };
  for (const [key, name] of TRANSPORTS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "settings-engine-option";
    button.setAttribute("aria-pressed", String(current === key));
    button.append(document.createTextNode(name));
    button.onclick = () => {
      options.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (select.value === key) return;
      select.value = key;
      renderSettingsTransport();
      select.dispatchEvent(new Event("change", { bubbles: true }));
      void applySettings();
    };
    options.append(button);
  }
  container.append(trigger, options);
  renderIcons();
}
elements.settingsButton.addEventListener("click", () => { renderSettingsEngines(); renderSettingsTransport(); renderSettingsProxyEngine(); });
function renderEnginePicker() {
  const [label, icon] = engineLabels[settings.searchEngine] || engineLabels.duckduckgo;
  engineButton.innerHTML = `${engineLogo(settings.searchEngine)}<span>${label}</span><i data-lucide="chevron-down"></i>`;
  engineMenu.replaceChildren();
  Object.entries(engineLabels).forEach(([key, [name, symbol]]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.innerHTML = `${engineLogo(key)}${name}`;
    button.addEventListener("click", () => {
      settings.searchEngine = key;
      localStorage.setItem("polestar-settings", JSON.stringify(settings));
      setStartPlaceholder();
      closeEngineMenu();
      renderEnginePicker();
      renderToolbarEngine();
    });
    engineMenu.append(button);
  });
  renderIcons();
}
function closeEngineMenu() { engineMenu.hidden = true; engineButton.setAttribute("aria-expanded", "false"); }
engineButton.addEventListener("click", () => { engineMenu.hidden = !engineMenu.hidden; engineButton.setAttribute("aria-expanded", String(!engineMenu.hidden)); });
document.addEventListener("click", (event) => { if (!event.target.closest(".engine-picker")) closeEngineMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeEngineMenu(); });
elements.settings.addEventListener("close", renderEnginePicker);
renderEnginePicker();
renderSettingsProxyEngine();
renderSettingsTransport();
const setupModal = document.querySelector("#setup-modal");
const setupForm = document.querySelector("#setup-form");
let setupEngine = settings.searchEngine;
function renderSetupEngines() {
  const container = document.querySelector("#setup-engines");
  container.replaceChildren();
  for (const [key, [name]] of Object.entries(engineLabels)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "setup-engine";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(setupEngine === key));
    const logo = document.createElement("span");
    logo.className = "setup-engine-logo";
    logo.innerHTML = engineLogo(key);
    const label = document.createElement("span");
    label.textContent = name;
    button.append(logo, label);
    button.onclick = () => { setupEngine = key; renderSetupEngines(); };
    container.append(button);
  }
}
function openSetup() {
  setupEngine = settings.searchEngine;
  renderSetupEngines();
  setupModal.querySelectorAll('input[name="setup-theme"]').forEach((radio) => {
    radio.checked = radio.value === settings.theme;
    radio.onchange = () => { if (radio.checked) document.body.dataset.theme = radio.value; };
  });
  setSetupStep(1);
  if (!setupModal.open) setupModal.showModal();
}
setupModal.addEventListener("cancel", (event) => event.preventDefault());
function setSetupStep(step) {
  setupModal.querySelectorAll(".setup-step").forEach((pane) => { pane.hidden = Number(pane.dataset.setupStep) !== step; });
  setupModal.setAttribute("aria-labelledby", step === 1 ? "setup-title" : "setup-title-look");
}
document.querySelector("#setup-next").addEventListener("click", () => setSetupStep(2));
document.querySelector("#setup-back").addEventListener("click", () => setSetupStep(1));
setupForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!setupModal.querySelector('[data-setup-step="1"]').hidden) { setSetupStep(2); return; }
  const theme = setupModal.querySelector('input[name="setup-theme"]:checked')?.value || settings.theme;
  settings = { ...settings, searchEngine: setupEngine, theme };
  localStorage.setItem("polestar-settings", JSON.stringify(settings));
  localStorage.setItem("polestar-setup-complete", "true");
  applyAppearance(); setStartPlaceholder(); renderEnginePicker(); renderToolbarEngine(); renderSettingsEngines();
  elements.searchEngine.value = settings.searchEngine;
  sound.play("success");
  setupModal.close();
});
const pageAddress = document.querySelector("#page-address");
const pageLoadLine = document.querySelector(".page-load-line");
let loadLineDoneTimer;
function resetPageLoadLine() {
  if (loadLineDoneTimer) { clearTimeout(loadLineDoneTimer); loadLineDoneTimer = null; }
  pageAddress.classList.remove("is-loading", "is-loaded");
}
function setPageLoadState(state) {
  if (!pageAddress) return;
  if (loadLineDoneTimer) { clearTimeout(loadLineDoneTimer); loadLineDoneTimer = null; }
  if (state === "loading") {
    pageAddress.classList.remove("is-loaded");
    if (!pageAddress.classList.contains("is-loading")) {
      void pageAddress.offsetWidth;
      pageAddress.classList.add("is-loading");
    }
  } else if (state === "done") {
    if (!pageAddress.classList.contains("is-loading")) return;
    pageAddress.classList.remove("is-loading");
    pageAddress.classList.add("is-loaded");
    loadLineDoneTimer = setTimeout(() => { pageAddress.classList.remove("is-loaded"); loadLineDoneTimer = null; }, 560);
  } else {
    pageAddress.classList.remove("is-loading", "is-loaded");
  }
}
function activeFrameIsLoading() {
  const tab = activeTab();
  return Boolean(tab && !tab.internal && !tab.isNewTab && tab.frame?.element?.classList.contains("loading"));
}
function syncPageLoadLine() {
  const tab = activeTab();
  if (!tab || tab.internal || tab.isNewTab) { setPageLoadState("idle"); return; }
  if (activeFrameIsLoading()) { setPageLoadState("loading"); return; }
  if (pageAddress.classList.contains("is-loading")) setPageLoadState("done");
}
const frameLoadObserver = new MutationObserver(() => syncPageLoadLine());
frameLoadObserver.observe(elements.frames, { subtree: true, attributes: true, attributeFilter: ["class"] });
if (pageLoadLine) pageLoadLine.dataset.ready = "1";
document.querySelector("#page-sidebar").onclick = () => toggleSidebar();
document.querySelector("#page-back").onclick = () => activeFrameAction("back");
document.querySelector("#page-forward").onclick = () => activeFrameAction("forward");
document.querySelector("#page-reload").onclick = () => activeFrameAction("reload");
document.querySelector("#page-fullscreen").onclick = toggleFullscreen;
document.querySelector("#page-favorite").onclick = toggleBookmark;
document.querySelector("#page-split").onclick = toggleSplitScreen;
document.querySelector("#page-store")?.remove();

let extensionPopup;
function fitExtensionPopup(panel, frame, anchor, options) {
  let observer = null;
  let mutationObserver = null;
  let stopped = false;
  let scheduled = false;
  const place = () => {
    const currentAnchor = [...document.querySelectorAll(".extension-action")].find(button => button.dataset.extensionId === anchor?.dataset.extensionId) || anchor;
    const bounds = currentAnchor?.getBoundingClientRect();
    const width = panel.getBoundingClientRect().width;
    const height = panel.getBoundingClientRect().height;
    const left = (bounds?.right ?? innerWidth - 12) - width;
    const top = (bounds?.bottom ?? 40) + 8;
    panel.style.maxHeight = `${Math.max(80, innerHeight - top - 8)}px`;
    panel.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, left))}px`;
    panel.style.top = `${Math.max(8, top)}px`;
    panel.style.right = "auto";
  };
  const measure = () => {
    if (stopped) return;
    try {
      if (options) { place(); return; }
      const doc = frame.contentDocument;
      const body = doc?.body;
      const root = doc?.documentElement;
      if (!body || !root) { place(); return; }
      const bodyRect = body.getBoundingClientRect();
      const width = Math.ceil(Math.max(body.scrollWidth, root.scrollWidth, bodyRect.width));
      const height = Math.ceil(Math.max(body.scrollHeight, root.scrollHeight, bodyRect.height));
      const headerHeight = panel.querySelector(".extension-popup-header")?.offsetHeight || 0;
      if (width > 0) panel.style.width = `${Math.max(180, Math.min(width + 2, 560, innerWidth - 16))}px`;
      if (height > 0) panel.style.height = `${Math.max(60, Math.min(height + headerHeight + 2, innerHeight - 16))}px`;
      place();
    } catch { place(); }
  };
  const schedule = () => {
    if (scheduled || stopped) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; measure(); });
  };
  const attach = () => {
    try {
      const doc = frame.contentDocument;
      const body = doc?.body;
      const root = doc?.documentElement;
      if (!body || !root || observer) return;
      observer = new ResizeObserver(schedule);
      observer.observe(body);
      observer.observe(root);
      mutationObserver = new MutationObserver(schedule);
      mutationObserver.observe(body, { childList: true, subtree: true, attributes: true, characterData: true });
    } catch {}
  };
  const tick = () => { attach(); measure(); };
  frame.addEventListener("load", tick);
  const startedAt = Date.now();
  const interval = setInterval(() => {
    tick();
    if (Date.now() - startedAt > 1500) clearInterval(interval);
  }, 60);
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, true);
  tick();
  const cleanup = () => {
    stopped = true;
    clearInterval(interval);
    observer?.disconnect();
    mutationObserver?.disconnect();
    frame.removeEventListener("load", tick);
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", place, true);
  };
  cleanup.measure = tick;
  return cleanup;
}
function closeExtensionPopup() {
  if (!extensionPopup) return;
  const { panel, frame, cleanup } = extensionPopup;
  extensionPopup = null;
  cleanup?.();
  sapphire?.unmountExtensionPopup(frame);
  panel.remove();
}
let extensionSidePanel;
function closeExtensionSidePanel() {
  if (!extensionSidePanel) return;
  const { panel, frame } = extensionSidePanel;
  extensionSidePanel = null;
  sapphire?.unmountExtensionPopup(frame);
  panel.remove();
}
async function showExtensionSidePanel(id, path, tabId = null) {
  const targetTabId = tabId ?? (activeTab() ? Number(activeTab().id.split("-")[1]) : null);
  if (extensionSidePanel?.id === id && extensionSidePanel.tabId === targetTabId) return true;
  closeExtensionSidePanel();
  const extension = sapphire?.getInstalledExtensions(targetTabId).find(item => item.id === id);
  const panel = document.createElement("aside");
  panel.className = "extension-sidepanel";
  panel.setAttribute("aria-label", `${extension?.name || "Extension"} side panel`);
  const header = document.createElement("div");
  header.className = "extension-popup-header";
  const title = document.createElement("span");
  title.textContent = extension?.name || "Extension";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close side panel");
  header.append(title, close);
  const frame = document.createElement("iframe");
  frame.title = `${extension?.name || "Extension"} side panel`;
  frame.allow = "clipboard-read; clipboard-write";
  panel.append(header, frame);
  document.body.append(panel);
  const entry = { panel, frame, id, tabId: targetTabId };
  extensionSidePanel = entry;
  close.onclick = closeExtensionSidePanel;
  try {
    const mounted = await sapphire.mountSidePanel(frame, id, targetTabId);
    if (!mounted) {
      if (extensionSidePanel === entry) closeExtensionSidePanel();
      toast("This extension does not provide a side panel.");
      return false;
    }
    if (extensionSidePanel !== entry) sapphire.unmountExtensionPopup(frame);
    return true;
  } catch (error) {
    if (extensionSidePanel === entry) closeExtensionSidePanel();
    toast(error.message || "Could not open side panel.");
    return false;
  }
}
async function showExtensionPopup(id, tabId, full = false) {
  if (extensionPopup?.id === id && !full) return true;
  closeExtensionPopup();
  const panel = document.createElement("div");
  panel.className = "extension-popup";
  const header = document.createElement("div");
  header.className = "extension-popup-header";
  const title = document.createElement("span");
  const extension = sapphire.getInstalledExtensions(tabId).find((item) => item.id === id);
  const options = extension?.manifest.options_ui?.page || extension?.manifest.options_page;
  const useOptions = options && (full || !extension.hasPopup);
  panel.classList.toggle("options-panel", Boolean(useOptions));
  if (options && !useOptions) {
    const settingsLink = document.createElement("button");
    settingsLink.className = "extension-settings";
    settingsLink.textContent = "Settings";
    settingsLink.onclick = () => showExtensionPopup(id, tabId, true);
    header.append(title, settingsLink);
  } else header.append(title);
  title.textContent = extension?.name || "Extension";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close extension panel");
  close.onclick = closeExtensionPopup;
  header.append(close);
  const frame = document.createElement("iframe");
  frame.title = "Extension popup";
  panel.append(header, frame);
  document.body.append(panel);
  const anchor = [...document.querySelectorAll(".extension-action")].find(button => button.dataset.extensionId === id);
  const cleanup = fitExtensionPopup(panel, frame, anchor, Boolean(useOptions));
  extensionPopup = { panel, frame, id, cleanup };
  try {
    const mounted = useOptions
      ? await sapphire.mountExtensionPage(frame, id, options, tabId)
      : await sapphire.mountExtensionPopup(frame, id, tabId);
    if (!mounted) {
      if (extensionPopup?.frame === frame) closeExtensionPopup();
      toast("This extension does not provide a compatible popup.");
      return false;
    }
    if (extensionPopup?.frame !== frame) sapphire.unmountExtensionPopup(frame);
    else {
      cleanup.measure?.();
      requestAnimationFrame(() => cleanup.measure?.());
      setTimeout(() => cleanup.measure?.(), 120);
    }
    return true;
  } catch (error) {
    if (extensionPopup?.frame === frame) closeExtensionPopup();
    toast(error.message || "Could not open extension.");
    return false;
  }
}
document.addEventListener("pointerdown", (event) => {
  if (extensionPopup && !event.target.closest(".extension-popup, .extension-action")) closeExtensionPopup();
});
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeExtensionPopup(); });

function renderExtensionToolbar() {
  const actions = document.querySelector(".page-actions");
  actions.querySelectorAll(".extension-action").forEach((button) => button.remove());
  for (const extension of sapphire?.getInstalledExtensions() || []) {
    if (!extension.enabled) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "extension-action";
    button.dataset.extensionId = extension.id;
    button.title = extension.name;
    const image = document.createElement("img");
    image.src = extension.iconUrl || "";
    image.alt = extension.name;
    button.append(image);
    button.onclick = () => {
      if (extensionPopup?.id === extension.id) { closeExtensionPopup(); return; }
      closeExtensionPopup();
      const tabId = activeTab() ? Number(activeTab().id.split("-")[1]) : null;
      const sidePanelPath = extension.manifest?.side_panel?.default_path;
      if (!extension.hasPopup && sidePanelPath) {
        if (extensionSidePanel?.id === extension.id && extensionSidePanel.tabId === tabId) closeExtensionSidePanel();
        else void showExtensionSidePanel(extension.id, sidePanelPath, tabId);
        return;
      }
      void showExtensionPopup(extension.id, tabId);
    };
    actions.prepend(button);
  }
}
function renderInstalledExtensions() {
  const list = document.querySelector("#catalog-installed");
  list.replaceChildren();
  for (const extension of sapphire?.getInstalledExtensions() || []) {
    const row = document.createElement("div");
    row.className = "catalog-entry";
    const icon = document.createElement("img");
    icon.src = extension.iconUrl || "/polestar-logo.svg";
    icon.alt = "";
    icon.onerror = () => { icon.removeAttribute("src"); icon.className = "catalog-shield"; };
    const name = document.createElement("span");
    name.textContent = extension.name;
    const toggle = document.createElement("button");
    toggle.textContent = extension.enabled ? "Disable" : "Enable";
    toggle.onclick = async () => {
      try { await sapphire.setExtensionEnabled(extension.id, !extension.enabled); renderInstalledExtensions(); }
      catch (error) { document.querySelector("#catalog-status").textContent = error.message; }
    };
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.onclick = async () => {
      if (!confirm(`Remove ${extension.name}?`)) return;
      try { await sapphire.uninstallExtension(extension.id); renderInstalledExtensions(); }
      catch (error) { document.querySelector("#catalog-status").textContent = error.message; }
    };
    row.append(icon, name, toggle, remove);
    list.append(row);
  }
  if (!list.childElementCount) list.textContent = "No extensions installed yet.";
  updateCatalogInstallButton();
}
const UBOL_ID = "ddkjiahejlhfcafbddmgiahcphecmpfh";
const DEFAULT_EXTENSIONS_KEY = "polestar-default-extensions";
function isUblockInstalled() {
  return Boolean(sapphire?.getInstalledExtensions().some((extension) => extension.id === UBOL_ID || /uBlock Origin Lite/i.test(extension.name || "")));
}
function updateCatalogInstallButton() {
  const button = document.querySelector("#install-ublock");
  if (!button) return;
  const installed = isUblockInstalled();
  button.disabled = installed;
  button.textContent = installed ? "Installed" : "Install";
}
async function installDefaultExtensions() {
  if (!sapphire || !engineReady) return;
  if (isUblockInstalled()) {
    localStorage.setItem(DEFAULT_EXTENSIONS_KEY, "done");
    updateCatalogInstallButton();
    return;
  }
  if (localStorage.getItem(DEFAULT_EXTENSIONS_KEY) === "done") return;
  try {
    const response = await fetch("/api/catalog/ublock", { signal: AbortSignal.timeout(90000) });
    if (!response.ok) return;
    await sapphire.installExtension(await response.arrayBuffer(), "ublock.zip");
    localStorage.setItem(DEFAULT_EXTENSIONS_KEY, "done");
    renderExtensionToolbar();
    renderInstalledExtensions();
  } catch (error) {
    console.error("Default uBlock Origin Lite install failed", error);
    toast("uBlock Origin Lite could not install by default. Install it from Extensions.");
  }
}
function openCatalog() {
  renderInstalledExtensions();
  document.querySelector("#catalog-modal").showModal();
}
document.querySelector("#close-catalog").onclick = () => document.querySelector("#catalog-modal").close();
async function installCatalogEntry(event, id, name) {
  const status = document.querySelector("#catalog-status");
  if (!sapphire || !engineReady) { status.textContent = "Proxy is not ready. Reload Polestar and try again."; return; }
  if (!confirm(`Install ${name} from its official GitHub release? Extensions can access proxied websites.`)) return;
  const button = event.currentTarget;
  button.disabled = true;
  status.textContent = "Downloading official release…";
  try {
    const response = await fetch(`/api/catalog/${id}`);
    if (!response.ok) throw new Error("Official release unavailable. Restart the server if recently updated.");
    await sapphire.installExtension(await response.arrayBuffer(), `${id}.zip`);
    status.textContent = "Installed. Reload open sites to apply content scripts.";
    renderExtensionToolbar();
    renderInstalledExtensions();
  } catch (error) { status.textContent = `Install failed: ${error.message}`; }
  finally { updateCatalogInstallButton(); }
}
document.querySelector("#install-ublock").onclick = (event) => installCatalogEntry(event, "ublock", "uBlock Origin Lite");

const pinDialog = document.querySelector("#add-pin-modal");
document.querySelector("#cancel-pin").onclick = () => pinDialog.close();
document.querySelector("#add-pin-form").onsubmit = (event) => {
  event.preventDefault();
  const input = document.querySelector("#pin-url");
  try {
    const value = input.value.trim();
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if (!["https:", "http:"].includes(url.protocol)) throw new Error();
    const group = shortcutGroups[0];
    group.items.push({ title: url.hostname.replace(/^www\./, ""), url: url.href });
    localStorage.setItem(group.key, JSON.stringify(group.items));
    renderShortcuts(group);
    input.value = "";
    pinDialog.close();
  } catch { input.setCustomValidity("Enter an HTTP or HTTPS URL."); input.reportValidity(); }
};
document.querySelector("#pin-url").oninput = (event) => event.target.setCustomValidity("");

const mobileNavQuery = window.matchMedia("(max-width: 820px)");
const mobileNavButton = document.querySelector("#mobile-nav-button");
const sidebarBackdrop = document.querySelector("#sidebar-backdrop");
function isMobileNav() { return mobileNavQuery.matches; }
function closeMobileSidebar() {
  elements.sidebar.classList.remove("mobile-open");
  if (isMobileNav()) elements.sidebar.scrollTop = 0;
}
function toggleSidebar() {
  if (isMobileNav()) {
    elements.sidebar.classList.remove("collapsed", "resizing");
    elements.sidebar.classList.toggle("mobile-open");
    elements.sidebar.scrollTop = 0;
  } else {
    closeMobileSidebar();
    elements.sidebar.classList.toggle("collapsed");
  }
}
function syncMobileSidebar() {
  if (isMobileNav()) elements.sidebar.classList.remove("collapsed", "resizing");
  else closeMobileSidebar();
}
mobileNavQuery.addEventListener?.("change", syncMobileSidebar);
syncMobileSidebar();
mobileNavButton?.addEventListener("click", toggleSidebar);
sidebarBackdrop?.addEventListener("click", closeMobileSidebar);
elements.sidebar.addEventListener("click", (event) => {
  if (!isMobileNav() || !elements.sidebar.classList.contains("mobile-open")) return;
  if (event.target.closest(".tab-item, [data-url], #new-tab-button, #ai-button, #roblox-button, #extensions-button, #cloud-button, #settings-button")) closeMobileSidebar();
}, true);
const resizeHandle = document.querySelector("#sidebar-resize");
let sidebarWidth = Math.max(180, Math.min(420, Number(localStorage.getItem("polestar-sidebar-width")) || 240));
let resizeStart;
function setSidebarWidth(width) {
  sidebarWidth = Math.max(180, Math.min(420, width));
  document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidth}px`);
}
setSidebarWidth(sidebarWidth);
resizeHandle.onpointerdown = (event) => {
  resizeStart = { x: event.clientX, collapsed: elements.sidebar.classList.contains("collapsed"), moved: false };
  resizeHandle.setPointerCapture(event.pointerId);
  elements.sidebar.classList.add("resizing");
};
resizeHandle.onpointermove = (event) => {
  if (!resizeHandle.hasPointerCapture(event.pointerId)) return;
  if (!resizeStart || (!resizeStart.moved && Math.abs(event.clientX - resizeStart.x) < 4)) return;
  resizeStart.moved = true;
  if (event.clientX < 95) elements.sidebar.classList.add("collapsed");
  else { elements.sidebar.classList.remove("collapsed"); setSidebarWidth(event.clientX); }
};
function finishResize() { elements.sidebar.classList.remove("resizing"); localStorage.setItem("polestar-sidebar-width", String(sidebarWidth)); }
resizeHandle.onpointerup = () => {
  if (resizeStart && !resizeStart.moved) elements.sidebar.classList.toggle("collapsed", !resizeStart.collapsed);
  resizeStart = null;
  finishResize();
};
resizeHandle.onpointercancel = finishResize;
resizeHandle.ondblclick = () => elements.sidebar.classList.toggle("collapsed");
let autoExpanded = false;
let sidebarHoverTimer;
elements.sidebar.addEventListener("pointerenter", () => {
  if (!elements.sidebar.classList.contains("collapsed") || resizeStart) return;
  clearTimeout(sidebarHoverTimer);
  sidebarHoverTimer = setTimeout(() => {
    if (!elements.sidebar.matches(":hover") || resizeStart) return;
    autoExpanded = true;
    elements.sidebar.classList.remove("collapsed");
  }, 380);
});
elements.sidebar.addEventListener("pointerleave", () => {
  clearTimeout(sidebarHoverTimer);
  if (!autoExpanded || resizeStart || elements.settings.open) return;
  sidebarHoverTimer = setTimeout(() => {
    if (elements.sidebar.matches(":hover")) return;
    autoExpanded = false;
    elements.sidebar.classList.add("collapsed");
  }, 300);
});
elements.settings.addEventListener("close", () => {
  if (autoExpanded && !elements.sidebar.matches(":hover")) {
    autoExpanded = false;
    elements.sidebar.classList.add("collapsed");
  }
});
resizeHandle.onkeydown = (event) => {
  if (!["ArrowLeft", "ArrowRight", "Enter"].includes(event.key)) return;
  event.preventDefault();
  if (event.key === "Enter") elements.sidebar.classList.toggle("collapsed");
  else { elements.sidebar.classList.remove("collapsed"); setSidebarWidth(sidebarWidth + (event.key === "ArrowRight" ? 16 : -16)); finishResize(); }
};
document.addEventListener("dragover", (event) => {
  if (document.querySelector(".tab-item.dragging") && elements.sidebar.classList.contains("collapsed") && event.clientX < 90) elements.sidebar.classList.remove("collapsed");
});
const pageInput = document.querySelector("#page-address-input");
pageAddress.addEventListener("submit", (event) => {
  event.preventDefault();
  toolbarSuggestions.close();
  if (activeTab()?.gameName && pageInput.value === activeTab().gameName) return;
  navigateActive(pageInput.value);
  pageInput.blur();
});
const pageSuggestions = document.createElement("div");
pageSuggestions.className = "search-suggestions page-suggestions";
pageSuggestions.id = "page-search-suggestions";
const toolbarSearchAnchor = document.createElement("div");
toolbarSearchAnchor.className = "toolbar-search-anchor";
const pageUrl = pageInput.closest(".page-url");
pageUrl.before(toolbarSearchAnchor);
toolbarSearchAnchor.append(pageUrl, pageSuggestions);
const toolbarEngine = document.createElement("div");
toolbarEngine.className = "engine-picker toolbar-engine";
toolbarEngine.innerHTML = '<button type="button" class="toolbar-engine-button" aria-label="Change search engine" aria-expanded="false"></button><div class="toolbar-engine-menu" hidden></div>';
pageUrl.append(toolbarEngine);
function renderToolbarEngine() {
  const picker = document.querySelector(".toolbar-engine");
  if (!picker) return;
  const trigger = picker.querySelector("button");
  const menu = picker.querySelector(".toolbar-engine-menu");
  trigger.innerHTML = engineLogo(settings.searchEngine);
  menu.replaceChildren();
  for (const [key, [name]] of Object.entries(engineLabels)) {
    const option = document.createElement("button");
    option.type = "button";
    option.innerHTML = engineLogo(key) + name;
    option.setAttribute("aria-pressed", String(key === settings.searchEngine));
    option.onclick = () => {
      settings.searchEngine = key;
      elements.searchEngine.value = key;
      localStorage.setItem("polestar-settings", JSON.stringify(settings));
      setStartPlaceholder();
      renderEnginePicker();
      renderToolbarEngine();
    };
    menu.append(option);
  }
  menu.hidden = true;
  trigger.setAttribute("aria-expanded", "false");
  trigger.onclick = () => {
    menu.hidden = !menu.hidden;
    trigger.setAttribute("aria-expanded", String(!menu.hidden));
  };
}
document.addEventListener("pointerdown", event => {
  if (event.target.closest(".toolbar-engine")) return;
  const menu = toolbarEngine.querySelector(".toolbar-engine-menu");
  menu.hidden = true;
  toolbarEngine.querySelector("button").setAttribute("aria-expanded", "false");
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    toolbarEngine.querySelector(".toolbar-engine-menu").hidden = true;
    toolbarEngine.querySelector("button").setAttribute("aria-expanded", "false");
  }
});
renderToolbarEngine();
const suggestionOptions = {
  localResults: query => {
    if (!settings.suggestions) return [];
    const needle = query.toLowerCase();
    return recentPages.filter(page => page.title.toLowerCase().includes(needle) ||
      page.url.toLowerCase().includes(needle)).slice(0, 2).map(page => ({ label: page.title, value: page.url }));
  },
  remoteResults: async (query, signal) => {
    if (!settings.suggestions || !proxyTransport) return [];
    const url = new URL("https://duckduckgo.com/ac/");
    url.searchParams.set("q", query);
    url.searchParams.set("type", "list");
    const response = await proxyTransport.request(url, "GET", null, [["accept", "application/json"]],
      AbortSignal.any([signal, AbortSignal.timeout(8000)]));
    if (response.status !== 200) return [];
    const data = await new Response(response.body).json();
    const entries = Array.isArray(data?.[1]) ? data[1] : Array.isArray(data) ? data : [];
    return entries.map(item => typeof item === "string" ? item : item?.phrase);
  },
  navigate: navigateActive,
  askAi: query => {
    const question = String(query || "").trim();
    if (!question) return;
    openInternal("ai");
    void ai.ask(question);
  }
};
const startSuggestions = bindSuggestions({
  ...suggestionOptions, input: elements.startSearch, list: elements.suggestions, surface: searchAnchor
});
const toolbarSuggestions = bindSuggestions({
  ...suggestionOptions, input: pageInput, list: pageSuggestions, surface: toolbarSearchAnchor
});
pageInput.addEventListener("blur", () => { pageInput.value = addressLabel(activeTab()); });
function internalViewNodes() {
  return { cloud: cloud.page, ai: ai.page, roblox: roblox.page, extensions: extensions.page, settings: elements.settingsForm };
}
function showInternalView(name) {
  const views = internalViewNodes();
  const target = views[name] || elements.settingsForm;
  for (const node of Object.values(views)) {
    if (node === target) {
      if (!internalPanel.contains(node)) internalPanel.append(node);
      node.hidden = false;
    } else if (internalPanel.contains(node)) {
      node.hidden = true;
    }
  }
}
const originalSwitchTab = switchTab;
switchTab = function(id) {
  closeExtensionPopup();
  startSuggestions.close();
  toolbarSuggestions.close();
  originalSwitchTab(id);
  const current = activeTab();
  internalPanel.hidden = !current?.internal;
  internalPanel.dataset.view = current?.internal || "";
  if (current?.internal) {
    showInternalView(current.internal);
    if (current.internal === "cloud") { renderIcons(); void cloud.load(); }
    else if (current.internal === "ai") { renderIcons(); void ai.load(); }
    else if (current.internal === "roblox") { renderIcons(); roblox.syncWisp?.(); roblox.applyTheme(settings.theme); }
    else if (current.internal === "extensions") { renderIcons(); extensions.load(); }
    else { populateSettings(); populateExtraSettings(); soundToggle.checked = soundEnabled; renderSettingsEngines(); }
  }
  if (activeTab()?.isNewTab) renderRecents();
  const tab = activeTab();
  pageAddress.hidden = !tab || (tab.isNewTab && !tab.blank);
  if (document.activeElement !== pageInput) pageInput.value = addressLabel(tab);
  if (!activeFrameIsLoading()) resetPageLoadLine();
  syncPageLoadLine();
};
const internalPanel = document.createElement("section");
internalPanel.className = "internal-panel";
internalPanel.hidden = true;
document.querySelector("#viewport").append(internalPanel);
function launchBlankCloak() {
  if (!settings.blankNewTab || window.self !== window.top || blankCloakDone) return false;
  let newWindow = null;
  try {
    newWindow = window.open("about:blank", "_blank");
    if (!newWindow) return false;
    const doc = newWindow.document;
    doc.title = "about:blank";
    doc.documentElement.style.cssText = doc.body.style.cssText = "margin:0;padding:0;overflow:hidden;background:#fff;";
    const host = doc.createElement("div");
    const iframe = doc.createElement("iframe");
    Object.assign(iframe.style, { position: "fixed", inset: "0", display: "block", border: "none", width: "100%", height: "100%", margin: "0", padding: "0", overflow: "hidden" });
    iframe.allow = "autoplay; fullscreen; gamepad; clipboard-read; clipboard-write";
    iframe.title = document.title;
    iframe.src = location.href;
    host.attachShadow({ mode: "closed" }).appendChild(iframe);
    doc.body.appendChild(host);
    blankCloakDone = true;
    window.location.replace("about:blank");
    setTimeout(() => { try { window.close(); } catch {} }, 100);
    return true;
  } catch (error) {
    blankCloakDone = false;
    try { newWindow?.close(); } catch {}
    console.error("Polestar about:blank launch failed", error);
    return false;
  }
}
function startBlankLaunch() {
  if (!settings.blankNewTab || window.self !== window.top || blankCloakDone) return;
  if (launchBlankCloak()) return;
  toast("Pop-up blocked. Click the page to open Polestar in an about:blank tab, or allow pop-ups for this site.");
  let retried = false;
  const retry = () => {
    if (retried || blankCloakDone) return;
    retried = true;
    document.removeEventListener("pointerdown", retry, true);
    document.removeEventListener("keydown", retry, true);
    if (!launchBlankCloak()) toast("Allow pop-ups for this site to run Polestar in an about:blank tab.");
  };
  document.addEventListener("pointerdown", retry, true);
  document.addEventListener("keydown", retry, true);
}
function openInternal(name) {
  if (name === "roblox") { openBloxPlayer(); return; }
  const url = "polestar://" + name;
  const existing = tabs.find(tab => tab.url === url);
  if (existing) switchTab(existing.id);
  else createTab(url);
}
elements.settingsButton.addEventListener("click", event => {
  event.stopImmediatePropagation();
  openInternal("settings");
}, true);
elements.settingsForm.querySelector('[aria-label="Close settings"]').hidden = true;
elements.settingsForm.addEventListener("change", () => {
  if (activeTab()?.internal === "settings") {
    soundEnabled = soundToggle.checked;
    localStorage.setItem("polestar-sounds", JSON.stringify(soundEnabled));
    void applySettings();
  }
});
elements.settingsForm.addEventListener("submit", event => {
  if (activeTab()?.internal === "settings") { event.preventDefault(); void applySettings(); }
});
const defaultApps = document.querySelector("#default-apps");
for (const [name, url] of [["TikTok", "https://tiktok.com/"], ["Discord", "https://discord.com/app"], ["YouTube", "https://youtube.com/"]]) {
  const button = document.createElement("button");
  button.type = "button";
  const image = document.createElement("img");
  image.src = faviconForUrl(url);
  image.alt = "";
  const label = document.createElement("span");
  label.textContent = name;
  button.append(image, label);
  button.addEventListener("click", () => navigateActive(url));
  defaultApps.append(button);
}
function ensureNewTab() {
  if (tabs.length) return;
  tabs.push({ id: `tab-${++tabCount}`, url: null, title: "New Tab", frame: null, isNewTab: true });
  renderTabs();
}
const originalNavigateTab = navigateTab;
navigateTab = function(tab, url) {
  originalNavigateTab(tab, url);
  ensureNewTab();
  if (tab.id === activeTabId) {
    if (!activeFrameIsLoading()) resetPageLoadLine();
    syncPageLoadLine();
  }
};
const originalCloseTab = closeTab;
closeTab = function(id) {
  const button = elements.tabs.querySelector(`[data-tab-id="${id}"]`);
  if (!button) { originalCloseTab(id); ensureNewTab(); return; }
  if (button.classList.contains("tab-leaving")) return;
  sound.play("tabClose");
  button.classList.remove("tab-enter");
  button.classList.add("tab-leaving");
  const siblings = [...elements.tabs.querySelectorAll(".tab-item:not(.tab-leaving)")].map((node) => ({ node, top: node.getBoundingClientRect().top }));
  const finish = () => {
    originalCloseTab(id);
    ensureNewTab();
    if (settings.reducedMotion) return;
    for (const { node, top } of siblings) {
      if (!node.isConnected) continue;
      const delta = top - node.getBoundingClientRect().top;
      if (Math.abs(delta) > 0.5) node.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], { duration: 190, easing: "cubic-bezier(.22,1,.36,1)" });
    }
  };
  setTimeout(finish, settings.reducedMotion ? 0 : 150);
};
function contextFavicon(tab) {
  if (!tab) return "sparkles";
  if (tab.internal === "roblox") return "gamepad-2";
  if (tab.internal) return internalIcon(tab.internal);
  if (tab.isNewTab) return "plus";
  const src = faviconForUrl(tab.url);
  if (!src) return "world";
  const image = document.createElement("img");
  image.src = src;
  image.alt = "";
  return image;
}
function contextCopy(text) {
  const value = String(text || "");
  if (!value) return;
  navigator.clipboard.writeText(value).then(() => toast("Copied."), () => toast("Could not copy."));
}
function contextDownload(url, name) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name || "";
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}
function contextSearchWeb() {
  const tab = activeTab();
  if (tab?.isNewTab && !tab.blank) {
    elements.startSearch?.focus?.();
    return;
  }
  createTab();
  window.setTimeout(() => document.querySelector("#start-search-input")?.focus?.(), 60);
}
initContextPanel({
  actions: {
    activeTab,
    currentUrl: () => activeTab()?.url || "",
    favicon: contextFavicon,
    canFavorite: canFavoriteTab,
    isFavorite: (tab) => Boolean(tab && bookmarks.some((bookmark) => bookmark.url === tab.url)),
    favorite: () => toggleBookmark(),
    back: () => activeFrameAction("back"),
    forward: () => activeFrameAction("forward"),
    reload: () => activeFrameAction("reload"),
    openTab: (url) => { createTab(url); },
    copy: contextCopy,
    download: contextDownload,
    openExtensions: () => openInternal("extensions"),
    openSearch: contextSearchWeb,
    searchUrl: (query) => `${SEARCH_ENGINES[settings.searchEngine] || SEARCH_ENGINES.duckduckgo}${encodeURIComponent(query)}`,
    tabForSource: (source) => tabs.find((tab) => tab.frame?.element?.contentWindow === source) || null
  }
});
window.setInterval(updateTabAudioButtons, 800);

