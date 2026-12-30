import { createTransport, normalizeWispUrl, probeWisp } from "./transport.js";
import { initBackground } from "./background.js";
import { connectFallback, createFallbackFrame } from "./fallback.js";
import { createCloudPage } from "./cloud.js";
import { createAiPage } from "./ai.js";
import { createRobloxPage } from "./roblox.js";
import { createMusicPage } from "./music.js";
import { createExtensionsPage } from "./extensions.js";
import { createKyroLauncher } from "./kyro.js";
import { addressLabel } from "./address-display.js";
import { bindSuggestions } from "./suggestions.js";
import { initContextPanel } from "./contextpanel.js";
import { captureRegion } from "./screenshot.js";
import { initInstallPrompt, isInstalledApp } from "./install.js";
import { engineLogo, proxyEngineLogo } from "./engine-logos.js";
import { initBootScreen, warmAssets } from "./preloader.js";
import { createSoundKit } from "./sound.js";

const elements = {
  rustWisp: document.querySelector("#rust-wisp-toggle"),
  addressForm: document.querySelector("#address-form"), address: document.querySelector("#address-input"), back: document.querySelector("#back-button"), forward: document.querySelector("#forward-button"), reload: document.querySelector("#reload-button"), bookmarkPage: document.querySelector("#bookmark-page"), splitButton: document.querySelector("#split-button"), fullscreenButton: document.querySelector("#fullscreen-button"),
  tabs: document.querySelector("#tab-list"), frames: document.querySelector("#frames"), startPage: document.querySelector("#start-page"), newTab: document.querySelector("#new-tab-button"), sidebar: document.querySelector("#sidebar"), sidebarToggle: document.querySelector("#sidebar-toggle"),
  settings: document.querySelector("#settings-modal"), settingsButton: document.querySelector("#settings-button"), settingsForm: document.querySelector("#settings-form"), searchEngine: document.querySelector("#search-engine"), wispUrl: document.querySelector("#wisp-url"), cloakPreset: document.querySelector("#cloak-preset"), cloakPresets: document.querySelector("#cloak-presets"), glass: document.querySelector("#glass-toggle"), motion: document.querySelector("#motion-toggle"), recentsToggle: document.querySelector("#recents-toggle"), connection: document.querySelector("#connection-state"),
  status: document.querySelector("#status-pill"), clock: document.querySelector("#clock"), greeting: document.querySelector("#greeting"), startSearchForm: document.querySelector("#start-search-form"), startSearch: document.querySelector("#start-search-input"), suggestions: document.querySelector("#search-suggestions"), recentGrid: document.querySelector("#recent-grid"), clearRecents: document.querySelector("#clear-recents"),
  clearCache: document.querySelector("#clear-cache"), clearAllData: document.querySelector("#clear-all-data"), blankTabs: document.querySelector("#blank-tabs-toggle")
};

const SEARCH_ENGINES = { duckduckgo: "https://duckduckgo.com/?q=", google: "https://www.google.com/search?q=", brave: "https://search.brave.com/search?q=", bing: "https://www.bing.com/search?q=", qwant: "https://www.qwant.com/?q=" };
const searchAnchor = document.createElement("div");
searchAnchor.className = "search-anchor";
elements.startSearchForm.before(searchAnchor);
searchAnchor.append(elements.startSearchForm, elements.suggestions);
const DEFAULT_SETTINGS = { transport: "libcurl", proxyEngine: "scramjet", rustWisp: true, searchEngine: "duckduckgo", wispUrl: "", vpnId: "", cloak: false, cloakPreset: "off", theme: "light", glass: true, reducedMotion: false, recents: true, suggestions: true, compactTabs: false, showClock: true, restoreTabs: true, startShortcuts: true, cloudDensity: "comfortable", cloudAdaptiveQuality: false, cloudStreamQuality: "top", cloudWithProxy: false, blankNewTab: false };
function readStored(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function escapeText(value) { return String(value).replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[character])); }
let settings = { ...DEFAULT_SETTINGS, ...readStored("polestar-settings", {}) };
// Startpage is gone. Saved settings that used it now use Qwant.
if (!SEARCH_ENGINES[settings.searchEngine]) settings.searchEngine = DEFAULT_SETTINGS.searchEngine;
if (!["standard", "high", "veryhigh", "top"].includes(settings.cloudStreamQuality)) settings.cloudStreamQuality = DEFAULT_SETTINGS.cloudStreamQuality;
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
function cloakPresetKey() { if (isInstalledApp()) return "coursera"; const key = settings.cloakPreset || (settings.cloak ? "newtab" : "off"); return CLOAK_PRESETS[key] ? key : "off"; }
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
// Online count footer: send one browser id while the tab is open.
const onlineFooter = document.querySelector("#site-footer");
const onlineCountText = document.querySelector("#online-count");
let memoryPresenceId = "";
function newPresenceId() {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch {}
  try { return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join(""); } catch {}
  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}
function presenceId() {
  const key = "polestar-client-id";
  try {
    let id = localStorage.getItem(key);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id || "")) { id = newPresenceId(); localStorage.setItem(key, id); }
    return id;
  } catch {
    if (!memoryPresenceId) memoryPresenceId = newPresenceId();
    return memoryPresenceId;
  }
}
const presenceClientId = presenceId();
async function refreshOnlineCount() {
  if (!onlineFooter || !onlineCountText) return;
  try {
    const response = await fetch("/api/presence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: presenceClientId }), cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    if (!Number.isFinite(data.online)) return;
    onlineCountText.textContent = data.online === 1 ? "1 online" : `${data.online} online`;
    onlineFooter.hidden = false;
  } catch {}
}
// VPN: per-location WireGuard exits through wireproxy and finalwisp on this server.
let vpnProfiles = [];
let vpnRustAvailable = false;
let vpnSelectedId = "direct";
let activeVpnId = "";
let vpnStatus = "off";
let vpnError = "";
let vpnLastProfileId = "";
let vpnBusy = false;
let vpnServerQuery = "";
const vpnButton = document.querySelector("#page-vpn");
const vpnPopover = document.querySelector("#vpn-popover");
function vpnPathId(url) {
  try { const match = /^\/wisp-vpn\/([a-z0-9][a-z0-9_-]{0,39})\/?$/.exec(new URL(url).pathname); return match ? match[1] : ""; }
  catch { return ""; }
}
function desiredVpnId() {
  if (!vpnProfiles.length) return "direct";
  if (settings.vpnId === "direct") return "direct";
  if (settings.vpnId && vpnProfiles.some((profile) => profile.id === settings.vpnId)) return settings.vpnId;
  return vpnProfiles[0].id;
}
function persistSettings() { try { localStorage.setItem("polestar-settings", JSON.stringify(settings)); } catch {} }
async function connectVpnProfile(id) {
  const profile = vpnProfiles.find((item) => item.id === id);
  if (!profile) throw new Error("That VPN server is not configured.");
  vpnSelectedId = id; vpnStatus = "connecting"; vpnError = "";
  renderVpnUi();
  try {
    const response = await fetch("/api/vpn/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }), cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "The VPN could not connect.");
    profile.ip = typeof data.ip === "string" ? data.ip : profile.ip || "";
    profile.connected = true;
    activeVpnId = id; vpnLastProfileId = id; vpnStatus = "connected"; vpnError = "";
    renderVpnUi();
    return data;
  } catch (error) {
    vpnStatus = activeVpnId ? "connected" : "error";
    vpnError = error?.message || "The VPN could not connect.";
    renderVpnUi();
    throw error;
  }
}
async function reconnectWispForVpn() {
  const nextWispUrl = effectiveWispUrl(settings);
  try {
    await probeWisp(nextWispUrl);
    const transport = await createTransport({ ...settings, wispUrl: nextWispUrl });
    controller.setTransport(transport);
    await connectFallback(transport);
    proxyTransport = transport;
    if (powerMouseController) {
      try { await powerMouseController.setTransport(powerMouseTransport(nextWispUrl, settings.transport)); }
      catch (error) { console.error("PowerMouse VPN transport update failed", error); }
    }
    tabs.forEach((tab) => tab.frame?.reload());
    checkWisp();
  } catch (error) {
    console.error("Wisp switch after VPN change failed", error);
    toast(error.message || "Could not switch the Wisp connection.");
    showConnectionError(error);
  }
}
async function applyVpnSelection(id, { force = false } = {}) {
  if (vpnBusy) return;
  if (id !== "direct" && !vpnProfiles.some((profile) => profile.id === id)) return;
  if (id === "direct") {
    const changed = Boolean(activeVpnId) || settings.vpnId !== "direct";
    vpnSelectedId = "direct"; settings.vpnId = "direct"; activeVpnId = ""; vpnStatus = "off"; vpnError = "";
    persistSettings(); renderVpnUi();
    if (engineReady && changed) await reconnectWispForVpn();
    return;
  }
  const profile = vpnProfiles.find((item) => item.id === id);
  if (id === activeVpnId && vpnStatus === "connected" && !force) { renderVpnUi(); return; }
  const previousActive = activeVpnId;
  const previousSelected = vpnSelectedId;
  vpnBusy = true;
  try {
    await connectVpnProfile(id);
    settings.vpnId = id;
    persistSettings();
    if (engineReady) await reconnectWispForVpn();
    renderVpnUi();
    toast(`VPN connected to ${profile.name} · ${profile.location}`);
  } catch (error) {
    vpnSelectedId = previousActive || previousSelected;
    renderVpnUi();
    toast(error?.message || "The VPN could not connect.");
  } finally { vpnBusy = false; }
}
async function startupVpnConnect() {
  try {
    const response = await fetch("/api/vpn/profiles", { cache: "no-store" });
    const data = response.ok ? await response.json() : null;
    vpnRustAvailable = Boolean(data?.available);
    vpnProfiles = Array.isArray(data?.profiles) ? data.profiles.filter((profile) => profile && typeof profile.id === "string" && typeof profile.name === "string").map((profile) => ({ id: profile.id, name: profile.name, location: typeof profile.location === "string" ? profile.location : "", ip: typeof profile.ip === "string" ? profile.ip : "", connected: Boolean(profile.connected) })) : [];
  } catch { vpnProfiles = []; vpnRustAvailable = false; }
  vpnSelectedId = desiredVpnId();
  renderVpnUi();
  if (vpnSelectedId === "direct") { activeVpnId = ""; vpnStatus = "off"; renderVpnUi(); return; }
  if (!vpnRustAvailable) {
    activeVpnId = ""; vpnStatus = "error"; vpnError = "Rust Wisp (finalwisp) is not installed on this server.";
    renderVpnUi(); return;
  }
  const attempt = vpnSelectedId;
  try {
    await connectVpnProfile(attempt);
  } catch (error) {
    activeVpnId = ""; vpnSelectedId = attempt; vpnStatus = "error";
    vpnError = error?.message || "The VPN could not connect.";
    renderVpnUi();
    console.warn("VPN autoconnect failed", error);
    window.setTimeout(() => toast(`VPN did not connect. Browsing uses the direct Wisp. ${vpnError}`), 1700);
  }
}
function positionVpnPopover() {
  if (!vpnPopover || vpnPopover.hidden || !vpnButton) return;
  const anchor = vpnButton.getBoundingClientRect();
  const bar = vpnButton.closest(".page-address");
  const barBottom = bar ? bar.getBoundingClientRect().bottom : anchor.bottom;
  const width = vpnPopover.offsetWidth || 252;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.right - width));
  const top = Math.max(0, Math.round(barBottom));
  const caret = Math.max(14, Math.min(width - 14, anchor.left + anchor.width / 2 - left));
  vpnPopover.style.left = `${Math.round(left)}px`;
  vpnPopover.style.top = `${top}px`;
  vpnPopover.style.setProperty("--vpn-caret-left", `${Math.round(caret - 5)}px`);
  vpnPopover.style.setProperty("--vpn-caret-x", `${Math.round(caret)}px`);
}
function openVpnPopover() {
  if (!vpnPopover) return;
  vpnPopover.hidden = false;
  vpnServerQuery = "";
  const search = document.querySelector("#vpn-server-search");
  if (search) search.value = "";
  vpnButton?.setAttribute("aria-expanded", "true");
  renderVpnUi();
  positionVpnPopover();
}
function closeVpnPopover() {
  if (!vpnPopover || vpnPopover.hidden) return;
  vpnPopover.hidden = true;
  vpnButton?.setAttribute("aria-expanded", "false");
}
function vpnSelectedTarget() {
  const saved = vpnProfiles.find((profile) => profile.id === settings.vpnId);
  return saved?.id || vpnLastProfileId || vpnProfiles[0]?.id || "";
}
function renderVpnServers() {
  const list = document.querySelector("#vpn-server-list");
  if (!list) return;
  const query = vpnServerQuery.trim().toLowerCase();
  const directActive = vpnSelectedId === "direct" && !activeVpnId;
  const entries = [{ id: "direct", name: "Direct", location: "This server · No VPN", active: directActive }].concat(
    vpnProfiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      location: profile.location || "VPN server",
      active: vpnStatus === "connected" && activeVpnId === profile.id ? true : vpnSelectedId === profile.id
    }))
  );
  const filtered = query ? entries.filter((entry) => `${entry.name} ${entry.location}`.toLowerCase().includes(query)) : entries;
  if (!filtered.length) {
    list.innerHTML = `<p class="vpn-server-empty">No servers match “${escapeText(vpnServerQuery.trim())}”.</p>`;
    return;
  }
  list.innerHTML = filtered.map((entry) => `<button type="button" class="vpn-server${entry.active ? " is-active" : ""}" role="option" aria-selected="${entry.active}" data-vpn-server="${escapeText(entry.id)}">
      <span class="vpn-server-dot${entry.active ? " is-on" : ""}"></span>
      <span class="vpn-server-copy"><strong>${escapeText(entry.name)}</strong><small>${escapeText(entry.location)}</small></span>
      ${entry.active ? `<span class="vpn-server-check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4.2L19 7"/></svg></span>` : ""}
    </button>`).join("");
}
function renderVpnUi() {
  const activeProfile = activeVpnId ? vpnProfiles.find((profile) => profile.id === activeVpnId) : null;
  const selectedProfile = vpnSelectedId !== "direct" ? vpnProfiles.find((profile) => profile.id === vpnSelectedId) : null;
  const shown = vpnStatus === "connected" ? activeProfile : selectedProfile;
  const connected = vpnStatus === "connected" && Boolean(activeProfile);
  const vpnMode = vpnSelectedId !== "direct" || Boolean(activeVpnId);
  if (vpnButton) {
    vpnButton.classList.toggle("vpn-connected", connected);
    vpnButton.classList.toggle("vpn-connecting", vpnStatus === "connecting");
    vpnButton.classList.toggle("vpn-error", vpnStatus === "error");
    vpnButton.title = connected ? `VPN: ${activeProfile.name} · ${activeProfile.location}` : vpnStatus === "connecting" ? "VPN: connecting…" : vpnStatus === "error" ? "VPN: not connected" : "VPN: direct";
    vpnButton.setAttribute("aria-label", vpnButton.title);
  }
  const setText = (selector, text) => { const node = document.querySelector(selector); if (node) node.textContent = text; };
  const hasServers = vpnProfiles.length > 0;
  let statusTitle = "Direct";
  let statusNote = "No VPN";
  let detailServer = "Direct";
  let detailLocation = "This server";
  let detailIp = "—";
  if (connected) {
    statusTitle = "Connected";
    statusNote = `Protected by ${activeProfile.name}`;
    detailServer = activeProfile.name;
    detailLocation = activeProfile.location || "Unknown";
    detailIp = activeProfile.ip || "Connected";
  } else if (vpnStatus === "connecting" && shown) {
    statusTitle = "Connecting…";
    statusNote = `Connecting to ${shown.name}`;
    detailServer = shown.name;
    detailLocation = shown.location || "Unknown";
    detailIp = "Connecting…";
  } else if (vpnStatus === "error" && shown) {
    statusTitle = "Not Connected";
    statusNote = "The VPN could not connect";
    detailServer = shown.name;
    detailLocation = shown.location || "Unknown";
  } else if (shown && vpnSelectedId !== "direct") {
    statusTitle = "Not Connected";
    statusNote = `Selected ${shown.name}`;
    detailServer = shown.name;
    detailLocation = shown.location || "Unknown";
  }
  setText("#vpn-provider", statusTitle);
  setText("#vpn-ip", statusNote);
  setText("#vpn-detail-server", detailServer);
  setText("#vpn-detail-location", detailLocation);
  setText("#vpn-detail-ip", detailIp);
  if (vpnPopover) vpnPopover.dataset.status = connected ? "connected" : vpnStatus;
  document.querySelectorAll(".vpn-mode-tab").forEach((tab) => {
    const on = tab.dataset.vpnMode === "vpn" ? vpnMode : !vpnMode;
    tab.setAttribute("aria-pressed", String(on));
  });
  const errorNode = document.querySelector("#vpn-error");
  if (errorNode) { errorNode.textContent = vpnError; errorNode.hidden = !vpnError; }
  const goButton = document.querySelector("#vpn-go");
  if (goButton) {
    const goLabel = vpnStatus === "connecting" ? "Connecting VPN" : connected ? "Disconnect VPN" : hasServers ? "Connect VPN" : "No VPN servers set up";
    goButton.disabled = vpnStatus === "connecting";
    goButton.title = goLabel;
    goButton.setAttribute("aria-label", goLabel);
    goButton.setAttribute("aria-pressed", String(connected));
  }
  renderVpnServers();
}
vpnButton?.addEventListener("click", (event) => {
  event.stopPropagation();
  if (vpnPopover && !vpnPopover.hidden) closeVpnPopover();
  else openVpnPopover();
});
document.addEventListener("pointerdown", (event) => {
  if (!vpnPopover || vpnPopover.hidden) return;
  if (event.target.closest("#vpn-popover, #page-vpn")) return;
  closeVpnPopover();
});
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeVpnPopover(); });
window.addEventListener("resize", positionVpnPopover);
document.querySelector("#vpn-go")?.addEventListener("click", () => {
  if (vpnBusy) return;
  if (activeVpnId && vpnStatus === "connected") { void applyVpnSelection("direct"); return; }
  const target = vpnSelectedTarget();
  if (!target) { toast("No VPN servers are set up yet."); return; }
  void applyVpnSelection(target, { force: true });
});
document.querySelector("#vpn-popover")?.addEventListener("click", (event) => {
  const modeTab = event.target.closest(".vpn-mode-tab");
  if (modeTab) {
    if (vpnBusy) return;
    if (modeTab.dataset.vpnMode === "direct") { void applyVpnSelection("direct"); return; }
    const target = vpnSelectedTarget();
    if (!target) { toast("No VPN servers are set up yet."); return; }
    void applyVpnSelection(target, { force: true });
    return;
  }
  const server = event.target.closest("[data-vpn-server]");
  if (server) {
    if (vpnBusy) return;
    const id = server.dataset.vpnServer || "";
    if (id === "direct") void applyVpnSelection("direct");
    else if (id) void applyVpnSelection(id);
  }
});
document.querySelector("#vpn-server-search")?.addEventListener("input", (event) => {
  vpnServerQuery = event.target.value || "";
  renderVpnServers();
});

function isUrl(value) { return /^(https?:\/\/|localhost(?::\d+)?(?:\/|$)|(?:[\w-]+\.)+[a-z]{2,}(?:\/|$))/i.test(value); }
function resolveInput(value) { const trimmed = value.trim(); if (!trimmed) return null; if (/^about:blank$/i.test(trimmed)) return "about:blank"; const internal = internalFromUrl(trimmed); if (internal) return "polestar://" + internal; if (isUrl(trimmed)) return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`; return `${SEARCH_ENGINES[settings.searchEngine]}${encodeURIComponent(trimmed)}`; }
function labelForUrl(url) { try { return new URL(url).hostname.replace(/^www\./, "") || "New Tab"; } catch { return "New Tab"; } }
const INTERNAL_TITLES = { cloud: "Cloud", ai: "AI", roblox: "Roblox", music: "Music", extensions: "Extensions", settings: "Settings" };
function internalFromUrl(url) { const match = /^polestar:\/\/(cloud|settings|ai|roblox|music|extensions|kyro|games)\/?$/i.exec(String(url || "").trim()); if (!match) return null; const name = match[1].toLowerCase(); return name === "kyro" || name === "games" ? "cloud" : name; }
function internalTitle(internal) { return INTERNAL_TITLES[internal] || internal || ""; }
function internalIcon(internal) { return internal === "cloud" ? "cloud" : internal === "ai" ? "sparkles" : internal === "music" ? "music" : internal === "extensions" ? "puzzle" : "settings-2"; }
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
function isQwantUrl(url) { try { return /(^|\.)qwant\.com$/i.test(new URL(url).hostname); } catch { return false; } }
function isQwantHost(url) {
  try { return /^https?:\/\//i.test(url) && /(^|\.)qwant\.com$/i.test(new URL(url).hostname); } catch { return false; }
}
function isBingUrl(url) { try { return /(^|\.)bing\.com$/i.test(new URL(url).hostname); } catch { return false; } }
function isBingHost(url) {
  try { return /^https?:\/\//i.test(url) && /(^|\.)bing\.com$/i.test(new URL(url).hostname); } catch { return false; }
}
function isSpotifyUrl(url) {
  try { const parsed = new URL(url); return /^https?:$/.test(parsed.protocol) && /(^|\.)spotify\.com$/i.test(parsed.hostname); } catch { return false; }
}
function updateDocumentCloak() { applyCloak(cloakPresetKey()); }

function applyAppearance() { document.body.dataset.theme = settings.theme; document.body.dataset.cloudDensity = settings.cloudDensity; document.body.classList.toggle("no-glass", !settings.glass); document.body.classList.toggle("reduce-motion", settings.reducedMotion); document.body.classList.toggle("compact-tabs", settings.compactTabs); document.body.classList.toggle("hide-start-shortcuts", !settings.startShortcuts); document.querySelector(".start-topline").hidden = !settings.showClock; document.querySelector("meta[name=theme-color]").content = settings.theme === "light" ? "#ffffff" : settings.theme === "dark" ? "#000000" : settings.theme === "frost" ? "#1d2640" : "#08080c"; roblox?.applyTheme?.(settings.theme); }
const SEARCH_ENGINE_NAMES = { duckduckgo: "DuckDuckGo", google: "Google", brave: "Brave", bing: "Bing", qwant: "Qwant" };
function setStartPlaceholder() { const name = SEARCH_ENGINE_NAMES[settings.searchEngine] || "DuckDuckGo"; elements.startSearch.placeholder = `Search with ${name} or enter URL`; }
function updateStatus(ready) { elements.status.classList.toggle("ready", ready); elements.status.querySelector("span").textContent = ready ? `Wisp Connected · ${engineName()} Ready` : "Connecting to Polestar Wisp…"; elements.connection.classList.toggle("ready", ready); elements.connection.lastChild.textContent = ready ? ` Wisp connected — ${engineName()} ready` : " Checking Polestar Wisp status…"; }
const tablerNames = { "settings-2":"settings", gamepad:"device-gamepad-2", sparkles:"sparkles", "volume-2":"volume-2", "volume-off":"volume-off", "panel-left-close":"layout-sidebar-left-collapse", "panel-left":"layout-sidebar", "rotate-cw":"refresh", "refresh-cw":"refresh", "chevron-left":"chevron-left", "chevron-right":"chevron-right", "columns-2":"layout-columns", "globe-2":"world", globe:"world", "maximize":"maximize", "ellipsis":"dots", "pencil":"pencil", "plus":"plus", search:"search", star:"star", puzzle:"puzzle", "chevron-down":"chevron-down", history:"history", x:"x", "arrow-left":"arrow-left", "arrow-right":"arrow-right", check:"check", play:"player-play", trash:"trash", music:"music", "music-off":"music-off", copy:"copy", camera:"camera", "eye-off":"eye-off", bolt:"bolt", "device-speaker":"device-speaker", "device-speaker-off":"device-speaker-off", home:"home", "trending-up":"trending-up", playlist:"playlist", "player-play":"player-play", "player-pause":"player-pause", "player-track-prev":"player-track-prev", "player-track-next":"player-track-next", "arrows-shuffle":"arrows-shuffle", repeat:"repeat", "repeat-once":"repeat-once", volume:"volume", "external-link":"external-link", clock:"clock", refresh:"refresh", list:"list", disc:"disc", microphone:"microphone", "microphone-2":"microphone-2", quote:"quote", waveform:"waveform", info:"info-circle", users:"users-group", user:"user", share:"share-3", album:"album", vinyl:"vinyl", headphones:"headphones", radio:"radio", flame:"flame", "chart-bar":"chart-bar", "playlist-add":"playlist-add", dots:"dots", "grip-vertical":"grip-vertical", "circle-minus":"circle-minus", minus:"minus" };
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
    const raw = element.dataset.lucide;
    const name = ["cloud", "heart"].includes(raw) ? raw : tablerNames[raw] || (raw.startsWith("filled:") ? raw : "");
    if (!name) return;
    const filled = name.startsWith("filled:");
    const file = filled ? name.slice(7) : name;
    const cacheKey = filled ? `filled:${file}` : file;
    if (!iconCache.has(cacheKey)) iconCache.set(cacheKey, fetch(`/tabler${filled ? "-filled" : ""}/${file}.svg`).then((response) => { if (!response.ok) throw new Error("Icon unavailable"); return response.text(); }));
    iconCache.get(cacheKey).then((svg) => {
      if (!element.isConnected) return;
      const template = document.createElement("template");
      template.innerHTML = svg;
      const icon = template.content.firstElementChild;
      icon.classList.add("tabler-icon");
      if (!filled) icon.setAttribute("stroke-width", "1.7");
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
function effectiveWispUrl(config = settings) {
  const url = new URL(normalizeWispUrl(config.wispUrl || ""));
  const hostedBase = url.host === location.host && ["/wisp/", "/wisp-rust/"].includes(url.pathname);
  if (hostedBase && activeVpnId && vpnStatus === "connected") {
    url.pathname = `/wisp-vpn/${encodeURIComponent(activeVpnId)}/`;
    return url.href;
  }
  if (config.rustWisp && hostedBase) url.pathname = "/wisp-rust/";
  return url.href;
}
function usesRustWisp(url) {
  try { const parsed = new URL(url); return parsed.host === location.host && (parsed.pathname === "/wisp-rust/" || parsed.pathname.startsWith("/wisp-vpn/")); } catch { return false; }
}
async function prepareRustWisp(url) {
  if (!usesRustWisp(url)) return true;
  const vpnId = vpnPathId(url);
  if (vpnId) return Boolean(activeVpnId && activeVpnId === vpnId && vpnStatus === "connected");
  try {
    const response = await fetch("/api/wisp/rust", { method: "POST", cache: "no-store" });
    const data = response.ok ? await response.json() : null;
    return Boolean(data && data.available);
  } catch { return false; }
}
function powerMouseTransport(wispUrl, transportName) {
  return transportName === "epoxy"
    ? { module: "/epoxy/index.mjs", options: [{ wisp: wispUrl }] }
    : { module: "/libcurl/index.mjs", options: [{ wisp: wispUrl, connections: [500, 400, 200] }] };
}
async function ensurePowerMouse(wispUrl = effectiveWispUrl(settings), transportName = settings.transport) {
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
    await startupVpnConnect();
    if (!settings.wispUrl) {
      const response = await fetch("/api/config", { cache: "no-store" });
      if (!response.ok) throw new Error("Restart the Polestar server to load its deployment configuration.");
      settings.wispUrl = normalizeWispUrl((await response.json()).wispUrl);
    } else settings.wispUrl = normalizeWispUrl(settings.wispUrl);
    let wispUrl = effectiveWispUrl(settings);
    if (usesRustWisp(wispUrl) && !(await prepareRustWisp(wispUrl))) {
      if (vpnPathId(wispUrl)) throw new Error("The VPN Wisp connection is not ready. Open the VPN menu and reconnect, or choose Direct.");
      settings.rustWisp = false;
      wispUrl = effectiveWispUrl(settings);
      console.warn("Rust Wisp is not available on this server. Using wisp-js.");
    }
    // Check the Wisp endpoint while the service worker starts, so both waits overlap.
    const wispProbe = probeWisp(wispUrl);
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
    const transport = await createTransport({ ...settings, wispUrl });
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
      try { await ensurePowerMouse(wispUrl, settings.transport); }
      catch (error) { console.error("PowerMouse failed to start", error); toast(error.message || "PowerMouse could not start."); showConnectionError(error); }
    } else if (settings.searchEngine === "qwant" || settings.searchEngine === "bing" || isQwantHost(activeTab()?.url || "") || isBingHost(activeTab()?.url || "") || isSpotifyUrl(activeTab()?.url || "")) {
      // Qwant, Bing, Spotify, Instagram and forced Google use PowerMouse, even when another engine is set.
      void ensurePowerMouse(wispUrl, settings.transport).catch((error) => console.error("PowerMouse failed to start", error));
    }
    void initializeSapphire().catch(error => console.error("Sapphire initialization failed", error));
    const selected = activeTabId;
    for (const tab of tabs) {
      if (!tab.isNewTab && !tab.frame) tab.restorePending = true;
    }
    switchTab(selected);
    bootEngineDone = true;
    finishBootIfReady();
    window.setTimeout(resumeSavedCloudGame, 0);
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
  request: cloudRequest,
  getSettings: () => settings,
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
  const existing = tabs.find(tab => /^https:\/\/(?:www\.)?roblox\.com\/login(?:[/?#]|$)/i.test(tab.url || ""));
  if (existing) { switchTab(existing.id); return; }
  createTab(target);
}
function openBloxPlayer(launch = {}) {
  const url = "polestar://roblox";
  const existing = tabs.find(tab => tab.url === url);
  roblox.setLaunch?.(launch);
  if (existing) switchTab(existing.id);
  else createTab(url);
  roblox.ensureOpen(launch);
  return tabs.find(tab => tab.url === url) || null;
}
function bloxId(value) {
  const text = String(value ?? "").trim();
  return /^[1-9]\d{0,18}$/.test(text) ? text : null;
}
function bloxServerId(value) {
  const text = String(value ?? "").trim();
  return /^[A-Za-z0-9-]{1,64}$/.test(text) ? text : null;
}
const ROBLOX_GAME_HOST = /^(?:(?:play|www)\.)?roblox\.com$|^play\.sitetest[1-3]\.robloxlabs\.com$/i;
const ROBLOX_LAUNCHER_HOST = /(^|\.)(roblox\.com|robloxlabs\.com)$/i;
const ROBLOX_PROTOCOL = /^(roblox-player|roblox-client|roblox)(?:-sitetest([1-3]))?:/i;
const ROBLOX_PROTOCOL_SCHEME = /^roblox:\/\/(?:experiences\/start\??|navigation\/game_details\??|)(.*)$/i;
const ROBLOX_LAUNCHER_PATH = /\/game\/placelauncher\.ashx$/i;
function bloxParam(params, name) {
  const wanted = name.toLowerCase();
  for (const [key, value] of params) if (key.toLowerCase() === wanted) return value;
  return undefined;
}
function isRobloxProtocolUri(value) {
  return ROBLOX_PROTOCOL.test(String(value ?? "").trim());
}
function parseRobloxLaunch(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^roblox:\/\//i.test(text)) {
    const match = ROBLOX_PROTOCOL_SCHEME.exec(text);
    if (!match) return null;
    const params = new URLSearchParams(match[1]);
    const placeId = bloxId(bloxParam(params, "placeId"));
    const serverId = bloxServerId(bloxParam(params, "gameInstanceId") ?? bloxParam(params, "gameId"));
    const userId = bloxId(bloxParam(params, "userId"));
    if (placeId) return serverId ? { placeId, gameInstanceId: serverId } : { placeId };
    if (userId) return { userId };
    return null;
  }
  const protocol = ROBLOX_PROTOCOL.exec(text);
  if (protocol) {
    const fields = new Map();
    for (const part of text.slice(protocol[0].length).split("+")) {
      const at = part.indexOf(":");
      if (at > 0) fields.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1));
    }
    if ((fields.get("launchmode") || "play").toLowerCase() !== "play") return null;
    const target = fields.get("placelauncherurl");
    if (!target) return null;
    let launcher;
    try { launcher = new URL(decodeURIComponent(target)); } catch { return null; }
    if (!/^https?:$/.test(launcher.protocol) || !ROBLOX_LAUNCHER_HOST.test(launcher.hostname) || !ROBLOX_LAUNCHER_PATH.test(launcher.pathname)) return null;
    const request = String(bloxParam(launcher.searchParams, "request") || "").toLowerCase();
    const placeId = bloxId(bloxParam(launcher.searchParams, "placeId"));
    if (request === "requestgame") return placeId ? { placeId } : null;
    if (request === "requestgamejob") {
      const serverId = bloxServerId(bloxParam(launcher.searchParams, "gameId") ?? bloxParam(launcher.searchParams, "jobId"));
      return placeId ? (serverId ? { placeId, gameInstanceId: serverId } : { placeId }) : null;
    }
    if (request === "requestfollowuser") {
      const userId = bloxId(bloxParam(launcher.searchParams, "userId"));
      return userId ? { userId } : null;
    }
    return null;
  }
  let url;
  try { url = new URL(text, "https://www.roblox.com"); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || !ROBLOX_GAME_HOST.test(url.hostname) || url.port || url.username || url.password) return null;
  if (url.pathname.replace(/\/+$/, "").toLowerCase() !== "/games/start") return null;
  const placeId = bloxId(bloxParam(url.searchParams, "placeId"));
  const serverId = bloxServerId(bloxParam(url.searchParams, "gameInstanceId"));
  if (!placeId) return null;
  return serverId ? { placeId, gameInstanceId: serverId } : { placeId };
}
function createRobloxLaunchPlugin(utils, onLaunch) {
  if (!utils?.ManagedPlugin) return null;
  const SELF_TARGETS = ["_self", "_parent", "_top", "_unfencedtop"];
  const LAUNCHING_PAGE = '<!doctype html><meta charset="utf-8"><title>Launching Roblox</title><body style="margin:0;display:grid;place-items:center;height:100vh;font:15px system-ui;background:Canvas;color:CanvasText">Roblox is opening in Polestar…';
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
  const handleProtocol = (win, value) => {
    if (typeof value !== "string" || !isRobloxProtocolUri(value)) return false;
    const launch = parseRobloxLaunch(value);
    if (launch) emit(launch);
    else console.warn("[blox-plugin] unsupported Roblox launch", value.slice(0, 120));
    return true;
  };
  const resolveGamesStart = (client, raw) => {
    let absolute;
    try { absolute = new URL(raw, client.meta.base.href).href; } catch { return null; }
    const direct = parseRobloxLaunch(absolute);
    if (direct?.placeId) return direct;
    try {
      const original = client.unrewriteUrl(absolute);
      if (original === absolute) return null;
      const launch = parseRobloxLaunch(original);
      return launch?.placeId ? launch : null;
    } catch { return null; }
  };
  const hookWindow = ({ client, window: win }) => {
    try {
      client.Proxy("window.open", {
        apply(context) {
          const target = context.args[1] == null ? "_blank" : String(context.args[1]).toLowerCase();
          if (SELF_TARGETS.includes(target) && context.args[0] == null) return;
          const raw = context.args[0] == null ? "" : String(context.args[0]);
          if (handleProtocol(win, raw)) { context.return(null); return; }
          const launch = raw ? resolveGamesStart(client, raw) : null;
          if (!launch) return;
          context.return(null);
          emit(launch);
        },
      });
    } catch (error) { console.warn("[blox-plugin] window.open hook failed", error); }
    const onClick = (event) => {
      if (event.defaultPrevented || (event.button !== 0 && event.button !== 1)) return;
      const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
      const anchor = path.find((node) => node instanceof win.Element && typeof node.matches === "function" && node.matches("a[href], area[href]"));
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";
      if (handleProtocol(win, href)) { event.preventDefault(); return; }
      const launch = resolveGamesStart(client, href) || resolveGamesStart(client, anchor.href);
      if (!launch) return;
      event.preventDefault();
      emit(launch);
    };
    win.addEventListener("click", onClick, true);
    win.addEventListener("auxclick", onClick, true);
    try {
      client.RawTrap(win.HTMLIFrameElement.prototype, "src", {
        set(context, value) {
          if (!handleProtocol(win, value)) context.set(value);
        },
      });
    } catch (error) { console.warn("[blox-plugin] iframe src hook failed", error); }
    try {
      client.Proxy("Element.prototype.setAttribute", {
        apply(context) {
          const [name, value] = context.args;
          if (typeof name !== "string" || name.toLowerCase() !== "src") return;
          if (typeof value !== "string" || !isRobloxProtocolUri(value)) return;
          if (!(context.this instanceof win.HTMLIFrameElement)) return;
          if (handleProtocol(win, value)) context.return(undefined);
        },
      });
    } catch (error) { console.warn("[blox-plugin] setAttribute hook failed", error); }
  };
  class RobloxLaunchPlugin extends utils.ManagedPlugin {
    constructor() { super("roblox-launch", []); }
    install(frame) {
      super.install(frame);
      this.tap(frame.hooks.init.post, (context) => { hookWindow(context); });
      this.tap(frame.hooks.fetch.intercept, (context, props) => {
        const parsed = context?.parsed;
        if (!parsed || parsed.isIframe) return;
        if (parsed.destination !== "document" && parsed.destination !== "iframe") return;
        let url;
        try { url = new URL(parsed.url.href || String(parsed.url)); } catch { return; }
        if (!ROBLOX_GAME_HOST.test(url.hostname)) return;
        if (url.pathname.replace(/\/+$/, "").toLowerCase() !== "/games/start") return;
        const launch = parseRobloxLaunch(url.href);
        if (!launch) return;
        let headers = null;
        try {
          const HeadersCtor = context.request?.initialHeaders?.constructor;
          if (HeadersCtor?.fromRawHeaders) {
            headers = HeadersCtor.fromRawHeaders([
              ["content-type", "text/html; charset=utf-8"],
              ["cache-control", "no-store"],
            ]);
          }
        } catch {}
        if (!headers) return;
        props.response = { body: LAUNCHING_PAGE, headers, status: 200, statusText: "OK" };
        emit(launch);
      });
    }
  }
  return new RobloxLaunchPlugin();
}
// Forward trusted left clicks from proxied pages to the main Polestar page. The
// capture listener is passive and never cancels the click, so site links and
// scripts keep working. The main page replays a mouse sequence for the Hilltop
// popunder script, which normally cannot see clicks inside the proxied iframe.
function createAdClickPlugin(utils) {
  if (!utils?.ManagedPlugin) return null;
  class AdClickPlugin extends utils.ManagedPlugin {
    constructor() { super("ad-click-bridge", []); }
    install(frame) {
      super.install(frame);
      this.tap(frame.hooks.init.post, (context) => {
        const win = context?.window;
        if (!win || win.__polestarAdClickBridge) return;
        win.__polestarAdClickBridge = true;
        const token = String(frame.element?.dataset?.adClickToken || "");
        win.addEventListener("click", (event) => {
          if (!event.isTrusted || event.button !== 0) return;
          const width = Math.max(1, Number(win.innerWidth) || 1);
          const height = Math.max(1, Number(win.innerHeight) || 1);
          try {
            win.top.postMessage({
              type: "polestar-ad-click",
              token,
              x: Math.min(1, Math.max(0, event.clientX / width)),
              y: Math.min(1, Math.max(0, event.clientY / height))
            }, "*");
          } catch {}
        }, { capture: true, passive: true });
      });
    }
  }
  return new AdClickPlugin();
}
async function cloudRequest(url) {
  if (!engineReady) await initializeEngine();
  if (!proxyTransport) throw new Error("Proxy unavailable. Check the connection and retry.");
  const signal = AbortSignal.timeout(15000);
  const response = await proxyTransport.request(new URL(url), "GET", null, [], signal);
  return new Response(response.body, { status: response.status, headers: response.headers });
}
const cloud = createCloudPage({
  onRender: renderIcons,
  request: cloudRequest,
  icon: name => {
    const element = document.createElement("i");
    element.dataset.lucide = name;
    return element;
  },
  launch: game => { launchCloudGame(game); },
  startKyro: game => { launchCloudGame(game); }
});
const ai = createAiPage({
  icon: name => {
    const element = document.createElement("i");
    element.dataset.lucide = name;
    return element;
  },
  onRender: renderIcons,
  getSiteLabel: () => {
    const tab = tabs.find(item => item.id === lastWebTabId);
    return tab && /^https?:\/\//i.test(tab.url || "") ? labelForUrl(tab.url) : "Shared tab";
  }
});
const roblox = createRobloxPage({
  getWisp: () => { try { return effectiveWispUrl(settings); } catch { return ""; } },
  playSound: (name) => sound.play(name)
});
const music = createMusicPage({ onRender: renderIcons, openExternal: url => { createTab(url); } });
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
const musicButton = document.querySelector("#music-button");
if (musicButton) musicButton.onclick = () => openInternal("music");
const extensionsButton = document.querySelector("#extensions-button");
if (extensionsButton) extensionsButton.onclick = () => openInternal("extensions");
gamesButton.onclick = () => openInternal("cloud");
function switchTab(id) { const previous = activeTabId; if (id === splitTabId) splitTabId = previous; activeTabId = id; const tab = activeTab(); if (!tab) return; if (isWebTab(tab)) lastWebTabId = tab.id; if ((engineReady || settings.proxyEngine === "invisiproxy" || settings.proxyEngine === "dynamo") && tab.restorePending) { tab.restorePending = false; navigateTab(tab, tab.url); return; } if (!tabs.some((item) => item.id === splitTabId)) splitTabId = undefined; elements.frames.classList.toggle("split", Boolean(splitTabId && tab.frame)); elements.startPage.classList.toggle("hidden", !tab.isNewTab); elements.startPage.classList.toggle("blank-tab", Boolean(tab.isNewTab && tab.blank)); tabs.forEach((item) => { item.frame?.element.classList.toggle("active", item.id === id); item.frame?.element.classList.toggle("split-secondary", item.id === splitTabId); }); elements.address.value = tab.isNewTab ? (tab.blank ? "about:blank" : "polestar://newtab") : tab.url; renderTabs(); updateBookmarkButton(); }
function closeTab(id) { const index = tabs.findIndex((tab) => tab.id === id); if (index === -1) return; const [tab] = tabs.splice(index, 1); if (tab.internal === "cloud" || internalFromUrl(tab.url) === "cloud") kyro?.stop?.(); if (tab.frame) removeTabFrame(tab); if (activeTabId === id) { const next = tabs[index] || tabs[index - 1] || createTab(); if (next.id !== activeTabId) switchTab(next.id); } switchTab(activeTabId); }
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
  iframe.dataset.adClickToken = `${tab.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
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
  const adClickPlugin = createAdClickPlugin(utils);
  if (adClickPlugin) plugins.push(adClickPlugin);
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
    if (tab.internal === "cloud") kyro?.stop?.();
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
    if (tab.internal === "cloud" && internal !== "cloud") kyro?.stop?.();
    removeTabFrame(tab);
    tab.url = "polestar://" + internal;
    tab.internal = internal;
    tab.title = internalTitle(internal);
    tab.isNewTab = false;
    tab.blank = false;
    switchTab(tab.id);
    return;
  }
  if (tab.internal === "cloud") kyro?.stop?.();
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
  // Spotify, Instagram, Qwant, Bing and Google searches always use PowerMouse; Brave Search uses Ultraviolet.
  // Only undo a forced engine when the tab moves to a URL that does not need it.
  const bypass = tab.forceBypass === url;
  if (bypass) tab.forceBypass = null;
  const forcePowerMouse = !bypass && (isSpotifyUrl(url) || isInstagramUrl(url) || isQwantUrl(url) || isBingUrl(url) || (settings.searchEngine === "google" && isGoogleUrl(url)));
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
    const useFallback = (error) => {
      toast(error.message || "PowerMouse could not start.");
      if (settings.proxyEngine === "powermouse") showConnectionError(error);
      else { tab.forcedEngine = null; tab.forceBypass = url; navigateTab(tab, url); }
    };
    if (!powerMouseController) {
      renderTabs();
      void ensurePowerMouse().then(() => { if (tabs.includes(tab) && tab.url === url && !tab.frame) navigateTab(tab, url); }).catch((error) => {
        console.error("PowerMouse failed to start", error);
        if (tabs.includes(tab) && tab.url === url) useFallback(error);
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
  if (event.origin !== location.origin) return;
  if (event.data?.type === "blox-sound") { sound.play(String(event.data.name || "click")); return; }
  if (event.data?.type !== "blox-open-login") return;
  openRobloxLoginTab();
});
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.data?.type !== "polestar-ad-click") return;
  const token = String(event.data.token || "");
  if (!token) return;
  const iframe = [...document.querySelectorAll('iframe[data-proxy-engine="scramjet"]')].find((candidate) => candidate.dataset.adClickToken === token);
  if (!iframe) return;
  const rect = iframe.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const ratioX = Number(event.data.x), ratioY = Number(event.data.y);
  const x = rect.left + (Number.isFinite(ratioX) ? Math.min(1, Math.max(0, ratioX)) : 0.5) * rect.width;
  const y = rect.top + (Number.isFinite(ratioY) ? Math.min(1, Math.max(0, ratioY)) : 0.5) * rect.height;
  const target = document.elementFromPoint(x, y) || iframe;
  const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: (window.screenX || 0) + x, screenY: (window.screenY || 0) + y, button: 0 };
  try {
    target.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
    target.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
    target.dispatchEvent(new MouseEvent("click", { ...base, buttons: 0, detail: 1 }));
  } catch {}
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
  if (internal) {
    add("external-link", "Open in new tab", () => createTab(tab.url));
    add("link", "Copy page link", () => contextCopy(`polestar://${internal}`));
  }
  add("rotate-cw", "Reload tab", () => tab.frame?.reload(), { disabled: tab.isNewTab || !tab.url || Boolean(internal) });
  add("copy", "Duplicate tab", () => createTab(tab.url), { disabled: tab.isNewTab || !tab.url || Boolean(internal) });
  if (!internal && !tab.isNewTab) add(tab.muted ? "volume-off" : "volume-2", tab.muted ? "Unmute tab" : "Mute tab", () => toggleTabMute(tab));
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
async function applySettings() { if (savingSettings) return; const next = { ...settings, transport: document.querySelector("#proxy-transport").value, proxyEngine: document.querySelector("#proxy-engine").value || "scramjet", rustWisp: Boolean(elements.rustWisp?.checked), searchEngine: elements.searchEngine.value, wispUrl: elements.wispUrl.value.trim() || DEFAULT_SETTINGS.wispUrl, cloakPreset: elements.cloakPreset?.value || "off", cloak: (elements.cloakPreset?.value || "off") !== "off", theme: document.querySelector("input[name=theme]:checked").value, glass: elements.glass.checked, reducedMotion: elements.motion.checked, recents: elements.recentsToggle.checked,
  suggestions: document.querySelector("#suggestions-toggle").checked, compactTabs: document.querySelector("#compact-tabs-toggle").checked, showClock: document.querySelector("#clock-toggle").checked,
  restoreTabs: document.querySelector("#restore-tabs-toggle").checked, startShortcuts: document.querySelector("#start-shortcuts-toggle").checked, cloudDensity: document.querySelector("#cloud-density").value, cloudWithProxy: document.querySelector("#cloud-proxy-toggle").checked, cloudAdaptiveQuality: document.querySelector("#cloud-quality-toggle").checked, cloudStreamQuality: document.querySelector("#cloud-stream-quality").value, blankNewTab: elements.blankTabs.checked };
  savingSettings = true;
  try {
    if (engineInitialization) await engineInitialization;
    next.wispUrl = normalizeWispUrl(next.wispUrl);
    let nextWispUrl = effectiveWispUrl(next);
    if (usesRustWisp(nextWispUrl) && !(await prepareRustWisp(nextWispUrl))) {
      next.rustWisp = false;
      nextWispUrl = effectiveWispUrl(next);
      if (elements.rustWisp) elements.rustWisp.checked = false;
      toast("Rust Wisp is not available on this server. Using wisp-js.");
    }
    const engineChanged = next.proxyEngine !== settings.proxyEngine;
    const changed = next.transport !== settings.transport || nextWispUrl !== effectiveWispUrl(settings);
    if (engineReady && changed) {
      await probeWisp(nextWispUrl);
      const transport = await createTransport({ ...next, wispUrl: nextWispUrl });
      controller.setTransport(transport);
      await connectFallback(transport);
      proxyTransport = transport;
      if (powerMouseController) {
        try { await powerMouseController.setTransport(powerMouseTransport(nextWispUrl, next.transport)); }
        catch (error) { console.error("PowerMouse transport update failed", error); toast(error.message || "PowerMouse could not change transport."); }
      }
      tabs.forEach((tab) => tab.frame?.reload());
    }
    if (next.proxyEngine === "powermouse" && engineReady && !powerMouseController) {
      try { await ensurePowerMouse(nextWispUrl, next.transport); }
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
function populateSettings() { document.querySelector("#proxy-transport").value = settings.transport; document.querySelector("#proxy-engine").value = settings.proxyEngine || "scramjet"; if (elements.rustWisp) elements.rustWisp.checked = Boolean(settings.rustWisp); elements.searchEngine.value = settings.searchEngine; elements.wispUrl.value = settings.wispUrl; if (elements.cloakPreset) elements.cloakPreset.value = cloakPresetKey(); renderCloakPresets(); elements.glass.checked = settings.glass; elements.motion.checked = settings.reducedMotion; elements.recentsToggle.checked = settings.recents; document.querySelector("#cloud-proxy-toggle").checked = Boolean(settings.cloudWithProxy); document.querySelector("#cloud-quality-toggle").checked = Boolean(settings.cloudAdaptiveQuality); document.querySelector("#cloud-stream-quality").value = settings.cloudStreamQuality; document.querySelector(`input[name=theme][value=${settings.theme}]`).checked = true; renderSettingsTransport(); renderSettingsProxyEngine(); }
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
elements.newTab.addEventListener("click", () => createTab()); elements.back.addEventListener("click", () => activeFrameAction("back")); elements.forward.addEventListener("click", () => activeFrameAction("forward")); elements.reload.addEventListener("click", () => reloadActivePage()); elements.bookmarkPage.addEventListener("click", toggleBookmark); elements.splitButton.addEventListener("click", toggleSplitScreen); elements.fullscreenButton.addEventListener("click", toggleFullscreen); elements.sidebarToggle.addEventListener("click", () => toggleSidebar());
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
    await probeWisp(effectiveWispUrl(settings));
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
updateClock(); setInterval(updateClock, 1000); void refreshOnlineCount(); setInterval(refreshOnlineCount, 20000); updateDocumentCloak(); applyAppearance(); setStartPlaceholder(); renderRecents(); renderBookmarks(); renderVpnUi(); renderIcons();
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
  const images = ["/polestar-logo.png", "/polestar-logo.svg", "/kyro-cloud-logo.png", "/ottaplay-logo.png", "/dynamo-logo.png", "/google-logo.svg", "/duckduckgo-logo.svg", "/brave-logo.svg", "/bing-logo.svg", "/qwant-logo.png", "/openai-logo.svg", "/anthropic-logo.svg", "/mistral-logo.svg", "/deepseek-logo.svg", "/scramjet-logo.png", "/uv-logo.png", "/invisiproxy-logo.png", "/powermouse-logo.png", "/roblox-logo.png", "/wasmrip-logo.svg", "/gmshelf-logo.svg", "/ottaplay-logo.png", "/ublock-icon.png", "/astra-logo.png", "/cloak/classroom.png", "/cloak/docs.png", "/cloak/canvas.png", "/cloak/quizlet.png", "/cloak/coursera.png", "/fonts/polestar-fonts.css", "/fonts/geist/Geist-Regular.woff2", "/fonts/geist/Geist-SemiBold.woff2", "/fonts/outfit/Outfit-latin.woff2", "/fonts/google-sans/GoogleSans-latin.woff2"];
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
initInstallPrompt();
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
// Custom tooltips: replace the browser title bubble with a Polestar-styled tip.
(() => {
  const tip = document.createElement("div");
  tip.className = "polestar-tooltip";
  tip.id = "polestar-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.append(tip);
  let target = null;
  let showTimer = 0;
  function positionTip() {
    if (!target) return;
    const rect = target.getBoundingClientRect();
    tip.style.left = "0px";
    tip.style.top = "0px";
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, innerWidth - width - 8));
    const top = rect.top - height - 9 >= 8 ? rect.top - height - 9 : Math.min(innerHeight - height - 8, rect.bottom + 9);
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }
  function show(element, delay = 320) {
    clearTimeout(showTimer);
    showTimer = setTimeout(() => {
      const title = element.getAttribute("title");
      if (!title) return;
      target = element;
      element.dataset.polestarTitle = title;
      element.removeAttribute("title");
      tip.textContent = title;
      tip.hidden = false;
      positionTip();
      requestAnimationFrame(() => { if (target === element) tip.classList.add("visible"); });
    }, delay);
  }
  function hide() {
    clearTimeout(showTimer);
    if (target) {
      const value = target.dataset.polestarTitle;
      if (value !== undefined && !target.hasAttribute("title")) target.setAttribute("title", value);
      delete target.dataset.polestarTitle;
      target = null;
    }
    tip.classList.remove("visible");
    tip.hidden = true;
    tip.textContent = "";
  }
  // Page frames carry the tab title in their title attribute for accessibility.
  // They are not controls, so never show that title or URL as a bottom tooltip.
  const tooltipTarget = (event) => {
    const element = event.target?.closest?.("[title]");
    if (!element || element.tagName === "IFRAME" || element.closest?.("#frames")) return null;
    return element;
  };
  document.addEventListener("pointerover", (event) => {
    const element = tooltipTarget(event);
    if (!element) { if (target) hide(); return; }
    if (element === target) return;
    if (target) hide();
    show(element);
  });
  document.addEventListener("pointerout", (event) => {
    if (target && !target.contains(event.relatedTarget)) hide();
  });
  document.addEventListener("focusin", (event) => {
    const element = tooltipTarget(event);
    if (!element) { if (target) hide(); return; }
    if (target && target !== element) hide();
    if (element.matches(":focus-visible")) show(element, 120);
  });
  document.addEventListener("focusout", () => { hide(); });
  document.addEventListener("pointerdown", () => { hide(); }, true);
  window.addEventListener("scroll", () => { hide(); }, true);
  window.addEventListener("resize", () => { hide(); });
})();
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
    activateTab: (id) => { const tab = findTab(id); if (tab) switchTab(tab.id); },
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
const engineLabels = { duckduckgo: ["DuckDuckGo", "duckduckgo.com"], google: ["Google", "google.com"], brave: ["Brave", "brave.com"], bing: ["Bing", "bing.com"], qwant: ["Qwant", "qwant.com"] };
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
let setupEngine = "duckduckgo";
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
  setupEngine = "duckduckgo";
  renderSetupEngines();
  setupModal.querySelectorAll('input[name="setup-theme"]').forEach((radio) => {
    radio.checked = radio.value === settings.theme;
    radio.onchange = () => { if (radio.checked) document.body.dataset.theme = radio.value; };
  });
  setSetupStep(1);
  if (!setupModal.open) {
    setupModal.showModal();
    setupModal.querySelector(".setup-card")?.focus({ preventScroll: true });
  }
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
document.querySelector("#page-reload").onclick = () => reloadActivePage();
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
      const width = Math.ceil(Math.max(body.scrollWidth, bodyRect.width));
      const height = Math.ceil(Math.max(body.scrollHeight, bodyRect.height));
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
  (document.querySelector(".browser-shell") || document.body).append(panel);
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
    image.alt = "";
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
  return { cloud: cloud.page, ai: ai.page, roblox: roblox.page, music: music.page, extensions: extensions.page, settings: elements.settingsForm };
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
  closeExtensionSidePanel();
  closeVpnPopover();
  startSuggestions.close();
  toolbarSuggestions.close();
  originalSwitchTab(id);
  const current = activeTab();
  internalPanel.hidden = !current?.internal;
  internalPanel.dataset.view = current?.internal || "";
  if (current?.internal) {
    showInternalView(current.internal);
    if (current.internal === "cloud") { renderIcons(); void cloud.load(); kyro?.sync?.(); }
    else if (current.internal === "ai") { renderIcons(); void ai.load(); }
    else if (current.internal === "roblox") { renderIcons(); roblox.ensureOpen?.(); roblox.syncWisp?.(); roblox.applyTheme(settings.theme); }
    else if (current.internal === "music") { renderIcons(); music.load(); }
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
// Show and start a system tab restored as the active tab before the engine finishes.
const bootInternalTab = activeTab();
if (bootInternalTab?.internal) switchTab(bootInternalTab.id);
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
  const url = "polestar://" + name;
  const existing = tabs.find(tab => tab.url === url);
  if (existing) switchTab(existing.id);
  else createTab(url);
}
function resumeSavedCloudGame() {
  const game = kyro?.savedGame?.();
  if (!game) return false;
  openInternal("cloud");
  void kyro.start(game);
  return true;
}
function reloadActivePage() {
  if (activeTab()?.internal === "cloud" && kyro?.restart?.()) return;
  activeFrameAction("reload");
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
async function contextScreenshotAi() {
  let image = "";
  try {
    image = await captureRegion();
  } catch (error) {
    if (error && ["AbortError", "NotAllowedError"].includes(error.name)) return;
    toast(error?.message || "Could not take a screenshot.");
    return;
  }
  if (!image) return;
  openInternal("ai");
  void ai.ask("Look at this screenshot. Describe what it shows, read any text in it, and answer any question you can see.", [image]);
}
function contextAskAi(query) {
  const question = String(query || "").trim();
  openInternal("ai");
  if (question) void ai.ask(question);
  else window.setTimeout(() => document.querySelector(".ai-composer textarea")?.focus?.(), 80);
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
    reload: () => reloadActivePage(),
    openTab: (url) => { createTab(url); },
    copy: contextCopy,
    download: contextDownload,
    screenshotAi: () => { void contextScreenshotAi(); },
    openExtensions: () => openInternal("extensions"),
    openInternal: (name) => openInternal(name),
    newTab: () => { createTab(); },
    newChat: () => { ai.newChat?.(); },
    exitCloud: () => kyro.stop(),
    cloudLive: () => Boolean(kyro.isLive?.()),
    askAi: contextAskAi,
    searchUrl: (query) => `${SEARCH_ENGINES[settings.searchEngine] || SEARCH_ENGINES.duckduckgo}${encodeURIComponent(query)}`,
    tabForSource: (source) => tabs.find((tab) => tab.frame?.element?.contentWindow === source) || null
  }
});
window.setInterval(updateTabAudioButtons, 800);

