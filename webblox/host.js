// Host page for Roblox's own browser client (binary type WebClientApp, pulled
// into vendor/webblox/engine by scripts/fetch-webblox.mjs).
//
// 1. Answers sw.js: every cross-origin request the engine makes arrives here
//    and goes out over Wisp through epoxy, which runs TLS in this page, so the
//    Wisp server never sees the session. Cookies live in a jar in localStorage.
// 2. Signs in through Roblox's sign-in APIs with Quick sign in (a code
//    approved on a device that is already signed in) or a username and
//    password. A session from a Scramjet 2 browser on this origin works too.
// 3. Boots WasmPlayer.js the way Roblox's WasmLoader.js does, pointed at the
//    engine on this server.
//
// ?placeId=<id> joins that experience (&gameInstanceId=<job id> one server of
// it); without a place the page is a launcher. With a Scramjet 2 proxy,
// roblox.com's Play button opens this page (integrations/scramjet/plugin.ts).

import { installProxyShims } from "./shims.js";

const ROOT = new URL("./", import.meta.url);
const ENGINE_BASE = new URL("engine", ROOT).href;
const WISP_KEY = "blox.wisp";
const JAR_KEY = "blox.cookies";
const MANUAL_KEY = "blox.manual";
// ?placeId=…&gameInstanceId=…: join that server of the place (roblox.com's
// Join on a server or a friend). The id is a job id, a UUID in practice.
// ?userId=… follows a friend: presence gives their place and server.
const launchParams = new URLSearchParams(location.search);
const initialPlaceId = String(launchParams.get("placeId") || "");
const initialServerId = String(launchParams.get("gameInstanceId") || "");
let targetPlaceId = /^[1-9]\d{0,18}$/.test(initialPlaceId) ? initialPlaceId : null;
let joinServer = targetPlaceId && /^[A-Za-z0-9-]{1,64}$/.test(initialServerId) ? { placeId: targetPlaceId, serverId: initialServerId } : null;
const followUserId = /^[1-9]\d{0,18}$/.test(String(launchParams.get("userId") || "")) ? String(launchParams.get("userId")) : null;
const SESSION = ".ROBLOSECURITY";
const SESSION_PREFIX = "_|WARNING:-DO-NOT-SHARE-THIS.";
const SESSION_CHECK = "https://users.roblox.com/v1/users/authenticated";
const LOGIN_URL = "https://auth.roblox.com/v2/login";
const QUICK_LOGIN_CREATE = "https://apis.roblox.com/auth-token-service/v1/login/create";
const QUICK_LOGIN_STATUS = "https://apis.roblox.com/auth-token-service/v1/login/status";
const QUICK_LOGIN_CANCEL = "https://apis.roblox.com/auth-token-service/v1/login/cancel";
const QUICK_LOGIN_QR = "https://apis.roblox.com/auth-token-service/v1/login/qr-code-image";
const csrfTokens = new Map();
const ROBLOX_HOST = /(^|\.)(roblox\.com|rbxcdn\.com|robloxlabs\.com)$/i;
// Dropped from what the engine sent: the browser's own values describe this
// page, not www.roblox.com, and epoxy sets length and host itself.
const DROP_REQUEST = new Set(["cookie", "content-length", "host", "origin", "referer", "connection"]);
// Dropped from what Roblox sent: epoxy already decoded the body, the cookies
// went into the jar, and the CORS and isolation headers are set by sw.js.
const DROP_RESPONSE = new Set([
  "content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "set-cookie",
  "access-control-allow-origin", "access-control-allow-credentials", "access-control-allow-headers",
  "access-control-allow-methods", "access-control-expose-headers", "cross-origin-opener-policy",
  "cross-origin-embedder-policy", "cross-origin-resource-policy", "strict-transport-security",
]);

const status = document.getElementById("status");
const say = (text) => {
  status.textContent = text;
};

// Roblox Error Code 279 means the game-server connection failed. Explain it
// under the engine's error code and show what to try next.
const errorCodeEl = document.getElementById("loading-error-code");
const errorTitleEl = document.getElementById("loading-error-title");
const errorMessageEl = document.getElementById("loading-error-message");
if (errorCodeEl) {
  const explain = () => {
    if (!/Error Code:\s*279\b/i.test(errorCodeEl.textContent) || errorCodeEl.textContent.includes("Could not connect")) return;
    errorCodeEl.textContent = `${errorCodeEl.textContent} Could not connect to the game server because of a network, firewall, or server issue. Check that your network allows WebTransport, press Reload, or pick another game.`;
    if (errorTitleEl) errorTitleEl.textContent = "Could not join the game";
    if (errorMessageEl && !errorMessageEl.textContent.trim()) errorMessageEl.textContent = "The game server did not accept the connection.";
  };
  new MutationObserver(explain).observe(errorCodeEl, { childList: true, characterData: true, subtree: true });
  explain();
}

// ---- Theme ------------------------------------------------------------------
// Follow the Polestar theme through the parent frame or the saved settings.

const THEMES = new Set(["aurora", "midnight", "ember", "frost", "dark", "light"]);
function applyTheme(theme) {
  if (THEMES.has(theme)) document.documentElement.dataset.theme = theme;
}
(() => {
  try {
    const parentTheme = parent !== window && parent.document?.body?.dataset?.theme;
    if (THEMES.has(parentTheme)) { applyTheme(parentTheme); return; }
  } catch {}
  try {
    const stored = JSON.parse(localStorage.getItem("polestar-settings") || "{}");
    if (THEMES.has(stored.theme)) applyTheme(stored.theme);
  } catch {}
})();
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin) return;
  if (event.data?.type === "polestar-theme") applyTheme(event.data.theme);
});

// ---- Wisp transport ---------------------------------------------------------

// Opened with ?wisp=<server> (the opener may be on another origin, so
// localStorage cannot carry it), the page remembers that server for the joins
// that follow. Otherwise it uses /wisp/ on this host, which server.ts serves.

function wispUrl() {
  const url = new URL(location.href);
  const given = url.searchParams.get("wisp");
  if (given !== null) {
    if (/^wss?:\/\//i.test(given)) localStorage.setItem(WISP_KEY, given);
    url.searchParams.delete("wisp");
    history.replaceState(history.state, "", url);
  }
  const stored = localStorage.getItem(WISP_KEY);
  if (stored && /^wss?:\/\//i.test(stored)) return stored;
  try {
    const settings = JSON.parse(localStorage.getItem("polestar-settings") || "{}");
    if (typeof settings.wispUrl === "string" && /^wss?:\/\//i.test(settings.wispUrl)) return settings.wispUrl;
  } catch {}
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/wisp/`;
}

const WISP = wispUrl();
// Epoxy waits forever on a Wisp server that never answers; give up instead.
const REQUEST_TIMEOUT_MS = 30_000;

const transport = (async () => {
  const { default: EpoxyTransport } = await import(new URL("epoxy.mjs", ROOT).href);
  const epoxy = new EpoxyTransport({ wisp: WISP });
  await epoxy.init();
  return epoxy;
})();

// ---- Cookie jar ---------------------------------------------------------------
// { name, value, domain, hostOnly, path, expires (ms, 0 = session) }

function readJar() {
  try {
    const jar = JSON.parse(localStorage.getItem(JAR_KEY) || "[]");
    return Array.isArray(jar) ? jar.filter((c) => !c.expires || c.expires > Date.now()) : [];
  } catch {
    return [];
  }
}

function writeJar(jar) {
  localStorage.setItem(JAR_KEY, JSON.stringify(jar));
}

function domainMatches(host, cookie) {
  return host === cookie.domain || (!cookie.hostOnly && host.endsWith(`.${cookie.domain}`));
}

function pathMatches(path, cookiePath) {
  return path === cookiePath || path.startsWith(cookiePath.endsWith("/") ? cookiePath : `${cookiePath}/`);
}

function cookieHeader(url) {
  return readJar()
    .filter((c) => domainMatches(url.hostname, c) && pathMatches(url.pathname, c.path))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

function putCookie(jar, cookie) {
  const kept = jar.filter((c) => !(c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path));
  if (!cookie.expires || cookie.expires > Date.now()) kept.push(cookie);
  return kept;
}

function parseSetCookie(url, line) {
  const [pair, ...attributes] = line.split(";");
  const eq = pair.indexOf("=");
  if (eq <= 0) return null;
  const cookie = {
    name: pair.slice(0, eq).trim(),
    value: pair.slice(eq + 1).trim(),
    domain: url.hostname,
    hostOnly: true,
    path: "/",
    expires: 0,
  };
  let maxAge = null;
  for (const attribute of attributes) {
    const at = attribute.indexOf("=");
    const key = (at < 0 ? attribute : attribute.slice(0, at)).trim().toLowerCase();
    const value = at < 0 ? "" : attribute.slice(at + 1).trim();
    if (key === "domain" && value) {
      const domain = value.replace(/^\./, "").toLowerCase();
      // A host may only set cookies for itself or a parent domain.
      if (url.hostname !== domain && !url.hostname.endsWith(`.${domain}`)) return null;
      cookie.domain = domain;
      cookie.hostOnly = false;
    } else if (key === "path" && value.startsWith("/")) {
      cookie.path = value;
    } else if (key === "expires") {
      const time = Date.parse(value);
      if (Number.isFinite(time)) cookie.expires = time;
    } else if (key === "max-age" && /^-?\d+$/.test(value)) {
      maxAge = Number(value);
    }
  }
  // Max-Age wins over Expires; zero or less deletes the cookie.
  if (maxAge !== null) cookie.expires = maxAge <= 0 ? 1 : Date.now() + maxAge * 1000;
  return cookie;
}

// `manual`: pasted here rather than taken from the Scramjet browser.
function storeSession(value, manual) {
  let jar = readJar().filter((c) => c.name !== SESSION);
  jar = putCookie(jar, { name: SESSION, value, domain: "roblox.com", hostOnly: false, path: "/", expires: 0 });
  writeJar(jar);
  localStorage.setItem(MANUAL_KEY, manual ? "1" : "0");
}

function forgetSession() {
  writeJar(readJar().filter((c) => c.name !== SESSION));
  csrfTokens.clear();
}

const savedSession = () => readJar().find((c) => c.name === SESSION)?.value ?? null;

// ---- Requests -----------------------------------------------------------------

// Roblox's game servers are reached over WebTransport at *.qdmux.roblox.com.
// Game joins keep the engine's own web rbx-user-agent (Roblox/Web …). Roblox
// only then fills joinScript.gameFqdn and assigns a server behind the qdmux
// WebTransport gateway. With Roblox/WinInet or Roblox/Darwin on gamejoin it
// returns no gameFqdn and can pick servers the browser cannot reach, which
// shows as error 279 (failed to connect to the game). Other Roblox requests
// use Roblox/WinInet without Browser/…, like the reference webblox relay.
function webUserAgent(value) {
  return String(value)
    .replace(/Roblox\/Web\b[^;]*?\bDesktop\b/i, "Roblox/WinInet")
    .replace(/\s*Browser\/[^\s;]+/gi, "")
    .trim();
}

// Finds a key anywhere in an object, case-insensitively.
function deepFind(obj, re) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const [key, value] of Object.entries(obj)) {
    if (re.test(key) && value != null && typeof value !== "object") return value;
  }
  for (const value of Object.values(obj)) {
    const found = deepFind(value, re);
    if (found !== undefined) return found;
  }
  return undefined;
}

function hexValue(value) {
  if (typeof value === "number") return value.toString(16);
  const text = String(value).trim();
  if (/^[0-9a-f]{32}$/i.test(text)) return text.toLowerCase();
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(text) && /[^0-9a-f]/i.test(text)) {
    try {
      return [...atob(text.replace(/-/g, "+").replace(/_/g, "/"))].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    } catch {
      return null;
    }
  }
  if (/^\d+$/.test(text)) return BigInt(text).toString(16);
  return text.replace(/[^0-9a-f]/gi, "").toLowerCase();
}

function ipHex(ip, bump = 0) {
  const octets = String(ip).split(".").map(Number);
  if (octets.length !== 4 || !octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return null;
  octets[3] += bump;
  if (octets[3] > 255) return null;
  return octets.map((n) => n.toString(16).padStart(2, "0")).join("");
}

function qdmuxFqdn(joinScript) {
  const token = deepFind(joinScript, /^netstack.?token(value)?$/i);
  const machine = joinScript.MachineAddress ?? deepFind(joinScript, /^machine.?address$/i);
  const port = joinScript.NetStackPort ?? joinScript.ServerPort ?? deepFind(joinScript, /^netstack.?port$/i);
  const udmux = joinScript.UdmuxEndpoints?.[0]?.Address;
  if (token == null || machine == null || port == null || !udmux) return null;
  const portNumber = Number(port);
  if (!Number.isInteger(portNumber) || portNumber <= 0 || portNumber > 0xffff) return null;
  const machineHex = /^\d+\.\d+\.\d+\.\d+$/.test(String(machine)) ? ipHex(machine) : hexValue(machine);
  const relayHex = ipHex(udmux, 1);
  const tokenHex = hexValue(token);
  if (!machineHex || !relayHex || !tokenHex) return null;
  // The engine builds the name from the raw bytes: 32 hex digits for the
  // token, 8 each for the two IPv4 addresses and 4 for the port.
  return `${tokenHex.padStart(32, "0")}-${machineHex.padStart(8, "0")}-${portNumber.toString(16).padStart(4, "0")}.${relayHex}.qdmux.roblox.com`;
}

function withGameFqdn(body) {
  try {
    const json = JSON.parse(new TextDecoder().decode(body));
    const raw = json?.joinScript;
    if (!raw) return body;
    const joinScript = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!joinScript || typeof joinScript !== "object") return body;
    if (typeof joinScript.gameFqdn === "string" && joinScript.gameFqdn.trim()) return body;
    const fqdn = qdmuxFqdn(joinScript);
    if (!fqdn) return body;
    joinScript.gameFqdn = fqdn;
    json.joinScript = typeof raw === "string" ? JSON.stringify(joinScript) : joinScript;
    return new TextEncoder().encode(JSON.stringify(json)).buffer;
  } catch {
    return body;
  }
}

// roblox.com's Join on a server or a friend names one server (game instance).
// The engine always asks gamejoin for any server of the place; for that
// place's first join (not a teleport), ask for the named one instead.
function joinNamedServer(target, body) {
  if (!joinServer || target.pathname !== "/v1/join-game" || !body) return body;
  try {
    const request = JSON.parse(new TextDecoder().decode(body));
    if (String(request.placeId) !== joinServer.placeId || request.isTeleport) return body;
    target.pathname = "/v1/join-game-instance";
    return new TextEncoder().encode(JSON.stringify({ ...request, gameId: joinServer.serverId })).buffer;
  } catch {
    return body;
  }
}

async function upstream({ url, method, headers, body }) {
  const target = new URL(url);
  const out = new Map();
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    if (!DROP_REQUEST.has(key) && !key.startsWith("sec-")) out.set(key, value);
  }
  const roblox = ROBLOX_HOST.test(target.hostname);
  const gameJoin = roblox && target.hostname === "gamejoin.roblox.com" && method === "POST" && /^\/v\d+\/join-/.test(target.pathname);
  const engineRbxAgent = out.get("rbx-user-agent") || "";
  out.set("origin", roblox ? "https://www.roblox.com" : target.origin);
  out.set("referer", roblox ? "https://www.roblox.com/" : `${target.origin}/`);
  if (roblox) {
    // Keep the engine's own Roblox/Web rbx-user-agent on game joins: Roblox
    // then picks a qdmux-reachable server and fills joinScript.gameFqdn.
    for (const name of ["rbx-user-agent", "user-agent"]) {
      if (!out.has(name)) continue;
      if (gameJoin && name === "rbx-user-agent" && /^Roblox\/Web\b/i.test(engineRbxAgent)) continue;
      out.set(name, webUserAgent(out.get(name)));
    }
  }
  if (gameJoin) body = joinNamedServer(target, body);
  const cookies = cookieHeader(target);
  if (cookies) out.set("cookie", cookies);

  const epoxy = await transport;
  let timer;
  const response = await Promise.race([
    epoxy.request(target, method, body && body.byteLength ? body : null, [...out], undefined),
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer from ${target.hostname} through the Wisp server ${WISP} in ${REQUEST_TIMEOUT_MS / 1000}s`)),
        REQUEST_TIMEOUT_MS,
      );
    }),
  ]).finally(() => clearTimeout(timer));
  let data = await new Response(response.body).arrayBuffer();

  let jar = null;
  const kept = [];
  for (const [name, value] of response.headers) {
    const key = name.toLowerCase();
    if (key === "set-cookie") {
      const cookie = parseSetCookie(target, value);
      if (cookie) jar = putCookie(jar ?? readJar(), cookie);
    } else if (key === "location") {
      kept.push([key, new URL(value, target).href]);
    } else if (!DROP_RESPONSE.has(key)) {
      kept.push([key, value]);
    }
  }
  if (jar) writeJar(jar);
  if (gameJoin && response.status === 200) data = withGameFqdn(data);
  return { status: response.status, statusText: response.statusText, headers: kept, body: data };
}

navigator.serviceWorker.addEventListener("message", async (event) => {
  const message = event.data;
  if (message?.type !== "blox-fetch") return;
  const [port] = event.ports;
  try {
    const result = await upstream(message);
    port.postMessage({ ok: true, ...result }, [result.body]);
  } catch (error) {
    console.error("[blox] relay failed:", message.method, message.url, error);
    port.postMessage({ ok: false, error: String(error?.message || error) });
  }
});
navigator.serviceWorker.startMessages();

// ---- Session ------------------------------------------------------------------

async function sessionAccepted() {
  const result = await upstream({ url: SESSION_CHECK, method: "GET", headers: [["accept", "application/json"]], body: null });
  return result.status === 200;
}

function headerValue(result, name) {
  const wanted = name.toLowerCase();
  for (const [key, value] of result.headers || []) if (String(key).toLowerCase() === wanted) return value;
  return null;
}

function responseJson(result) {
  try { return JSON.parse(new TextDecoder().decode(result.body)); } catch { return null; }
}

// Roblox answers a state-changing POST without its XSRF token with 403 and a
// fresh x-csrf-token header. Remember the token for that host and retry once.
async function postJson(url, payload, allowRetry = true) {
  const host = new URL(url).hostname;
  const headers = [["accept", "application/json"], ["content-type", "application/json"], ["user-agent", navigator.userAgent]];
  const previous = csrfTokens.get(host) || null;
  if (previous) headers.push(["x-csrf-token", previous]);
  const result = await upstream({
    url,
    method: "POST",
    headers,
    body: new TextEncoder().encode(JSON.stringify(payload ?? {})).buffer,
  });
  const token = headerValue(result, "x-csrf-token");
  if (token) csrfTokens.set(host, token);
  if (result.status === 403 && token && token !== previous && allowRetry) return postJson(url, payload, false);
  return result;
}

function challengeMessage(result) {
  const type = String(headerValue(result, "rblx-challenge-type") || "").toLowerCase();
  if (!type && !headerValue(result, "rblx-challenge-id")) return null;
  if (/two.?step|2step/.test(type)) return "Roblox asked for 2-step verification. Sign in on the Roblox page to finish it.";
  if (/captcha/.test(type)) return "Roblox asked for a security check on this network. Sign in on the Roblox page to finish it.";
  return "Roblox asked for an extra security check. Sign in on the Roblox page to finish it.";
}

function authError(result, fallback) {
  const challenge = challengeMessage(result);
  if (challenge) return challenge;
  const data = responseJson(result);
  const detail = data?.errors?.[0]?.message || (typeof data?.message === "string" ? data.message : "");
  if (/match your location|same network/i.test(detail)) return "Roblox could not match the login to your network. Quick sign in only works when the Polestar server and your other device are on the same network. The proxy can mask your location, which may trigger Roblox's servers. Use Username & password, or sign in on the Roblox page.";
  if (result.status === 429) return "Roblox is limiting sign-in attempts. Wait a minute, then try again.";
  if (/captcha/i.test(detail)) return "Roblox asked for a security check on this network. Sign in on the Roblox page to finish it.";
  if (/two.?step|2-step|verification/i.test(detail)) return "Roblox asked for 2-step verification. Sign in on the Roblox page to finish it.";
  if (/csrf|xsrf/i.test(detail)) return "Roblox refused the sign-in request. Try again.";
  return detail || fallback;
}

function formatQuickCode(code) {
  const text = String(code || "");
  return /^[A-Za-z0-9]{6}$/.test(text) ? `${text.slice(0, 3)} ${text.slice(3)}` : text;
}

function quickQrUrl(data) {
  const path = typeof data?.imagePath === "string" ? data.imagePath.trim() : "";
  if (/^https:\/\/apis\.roblox\.com\//i.test(path)) return path;
  if (path) return `https://apis.roblox.com/auth-token-service${path.startsWith("/") ? "" : "/"}${path}`;
  return `${QUICK_LOGIN_QR}?key=${encodeURIComponent(data.privateKey)}&code=${encodeURIComponent(data.code)}`;
}

// A Scramjet 2 browser on this origin (its controller) keeps its cookie jar in
// IndexedDB, so signing in to roblox.com there leaves .ROBLOSECURITY where
// this page can read it. Never creates the database when it is missing.
function proxySession() {
  return new Promise((resolve) => {
    const open = indexedDB.open("__scramjet_controller");
    open.onupgradeneeded = () => open.transaction.abort();
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const db = open.result;
      const finish = (value) => {
        db.close();
        resolve(value);
      };
      try {
        const get = db.transaction("state", "readonly").objectStore("state").get("cookies");
        get.onsuccess = () => finish(sessionFromDump(get.result?.cookies));
        get.onerror = () => finish(null);
      } catch {
        finish(null);
      }
    };
  });
}

// The controller stores CookieJar.dump(): JSON of { [key]: { name, value, domain, … } }.
function sessionFromDump(dump) {
  if (typeof dump !== "string") return null;
  let cookies;
  try {
    cookies = JSON.parse(dump);
  } catch {
    return null;
  }
  for (const cookie of Object.values(cookies ?? {})) {
    if (String(cookie?.name || "").toLowerCase() !== ".roblosecurity" || typeof cookie.value !== "string" || !cookie.value) continue;
    if (/^\.?(?:[^.]+\.)*roblox\.com$/i.test(String(cookie.domain))) return cookie.value;
  }
  return null;
}

// Puts a candidate session in the jar and keeps it only if Roblox accepts it.
async function trySession(value, manual) {
  storeSession(value, manual);
  if (await sessionAccepted()) return true;
  forgetSession();
  return false;
}

let signedInNotified = false;
let signInButton = null;
let signInBanner = null;
function refreshSignInButton() {
  if (signInBanner) signInBanner.hidden = signedInNotified;
  if (!signInButton) return;
  signInButton.disabled = signedInNotified;
  signInButton.textContent = signedInNotified ? "Signed in" : "Sign in";
  signInButton.classList.toggle("is-signed-in", signedInNotified);
}
function hostWindows() {
  const windows = [];
  try { if (parent !== window) windows.push(parent); } catch {}
  try { if (window.opener && window.opener !== window && !windows.includes(window.opener)) windows.push(window.opener); } catch {}
  return windows;
}
function notifyHosts(message) {
  for (const target of hostWindows()) {
    try { target.postMessage(message, location.origin); } catch {}
  }
}
function notifyParentSignedIn() {
  refreshSignInButton();
  if (signedInNotified) return;
  signedInNotified = true;
  refreshSignInButton();
  notifyHosts({ type: "blox-session", signedIn: true });
}

// On the launcher, watch the saved session and the proxy browser cookie jar.
// When a sign-in is found, tell the parent so the sign-in banner closes.
async function watchSignedIn() {
  if (signedInNotified) return;
  let last = null;
  const check = async () => {
    if (signedInNotified) return true;
    try {
      const manual = localStorage.getItem(MANUAL_KEY) === "1";
      const saved = savedSession();
      const proxied = await proxySession();
      const order = manual ? [saved, proxied] : [proxied, saved];
      const value = order.find(Boolean);
      if (!value || value === last) return false;
      last = value;
      const beforeJar = localStorage.getItem(JAR_KEY);
      const beforeManual = localStorage.getItem(MANUAL_KEY);
      const accepted = await trySession(value, value === saved && manual).catch(() => false);
      if (accepted) { notifyParentSignedIn(); return true; }
      if (beforeJar === null) localStorage.removeItem(JAR_KEY); else localStorage.setItem(JAR_KEY, beforeJar);
      if (beforeManual === null) localStorage.removeItem(MANUAL_KEY); else localStorage.setItem(MANUAL_KEY, beforeManual);
    } catch {}
    return false;
  };
  void check();
  const timer = setInterval(() => {
    if (signedInNotified) { clearInterval(timer); return; }
    void check();
  }, 2500);
}

// Joining needs a signed-in account (gamejoin answers 524 "Not authorized"
// otherwise), so this runs before the engine starts and only then.
function askForSession(expired) {
  return new Promise((resolve) => {
    const shade = document.createElement("div");
    shade.className = "session";
    shade.innerHTML = `
      <section class="session-panel" role="dialog" aria-modal="true" aria-labelledby="session-title">
        <header class="session-head">
          <img src="/roblox-logo.png" alt="">
          <div>
            <h1 id="session-title"></h1>
            <p class="session-sub">Sign in inside Polestar. Use Quick sign in with a device you are already signed in on, or type your username and password.</p>
          </div>
        </header>
        <div class="session-tabs" role="tablist" aria-label="Sign-in method">
          <button type="button" role="tab" data-method="quick" aria-selected="true">Quick sign in</button>
          <button type="button" role="tab" data-method="password" aria-selected="false">Username &amp; password</button>
          <button type="button" role="tab" data-method="cookie" aria-selected="false">Cookie</button>
        </div>
        <section class="session-pane" data-pane="quick" role="tabpanel">
          <div class="quick-login">
            <img class="quick-login-qr" alt="Quick sign in QR code" hidden>
            <div class="quick-login-info">
              <span class="quick-login-label">Login code</span>
              <output class="quick-login-code" aria-live="polite">…</output>
              <span class="quick-login-tip">Scan the QR code with the Roblox app, or enter this code on your other device.</span>
            </div>
          </div>
          <p>On your other device, open <strong>Account Settings → Quick Login</strong> to get the code, or scan the QR code with the Roblox app.</p>
          <p class="session-status" role="status" aria-live="polite"></p>
          <p class="session-note">Quick sign in works only when this server and your other device are on the same network. The proxy can mask your location, which may trigger Roblox's servers and make Quick sign in fail. If it fails, use Username &amp; password or Sign in on the Roblox page.</p>
          <div class="session-actions"><button type="button" class="secondary" data-action="new-code">New code</button></div>
        </section>
        <section class="session-pane" data-pane="password" role="tabpanel" hidden>
          <form class="password-form" novalidate>
            <label>Username<input name="username" autocomplete="username" autocapitalize="off" spellcheck="false"></label>
            <label>Password<input name="password" type="password" autocomplete="current-password"></label>
            <p class="error" role="alert"></p>
            <div class="session-actions"><button type="submit">Sign in</button></div>
          </form>
        </section>
        <section class="session-pane" data-pane="cookie" role="tabpanel" hidden>
          <form class="cookie-form" novalidate>
            <p>Paste your <code>.ROBLOSECURITY</code> cookie value. It stays in this browser and is sent only to Roblox.</p>
            <input name="cookie" type="password" autocomplete="off" spellcheck="false" aria-label=".ROBLOSECURITY cookie">
            <p class="error" role="alert"></p>
            <div class="session-actions"><button type="submit">Sign in</button></div>
          </form>
        </section>
        <p class="error session-error" role="alert"></p>
        <footer class="session-foot">
          <span class="session-note">Sign-in details go only to Roblox.</span>
          <span class="session-foot-actions">
            <button type="button" class="secondary" data-action="roblox-page" hidden>Sign in on the Roblox page</button>
            <button type="button" class="secondary" data-action="back">Back</button>
          </span>
        </footer>
      </section>`;
    const panel = shade.querySelector(".session-panel");
    const titleEl = shade.querySelector("#session-title");
    const errorEl = shade.querySelector(".session-error");
    const tabs = [...shade.querySelectorAll(".session-tabs [data-method]")];
    const panes = [...shade.querySelectorAll("[data-pane]")];
    const quickPane = shade.querySelector('[data-pane="quick"]');
    const codeEl = quickPane.querySelector(".quick-login-code");
    const qrEl = quickPane.querySelector(".quick-login-qr");
    const statusEl = quickPane.querySelector(".session-status");
    const newCodeBtn = quickPane.querySelector('[data-action="new-code"]');
    const passwordForm = shade.querySelector(".password-form");
    const [userInput, passInput] = passwordForm.querySelectorAll("input");
    const passError = passwordForm.querySelector(".error");
    const passSubmit = passwordForm.querySelector('button[type="submit"]');
    const cookieForm = shade.querySelector(".cookie-form");
    const cookieInput = cookieForm.querySelector("input");
    const cookieError = cookieForm.querySelector(".error");
    const cookieSubmit = cookieForm.querySelector('button[type="submit"]');
    const robloxPageButton = shade.querySelector('[data-action="roblox-page"]');
    titleEl.textContent = expired ? "Your Roblox session expired" : "Sign in to Roblox";
    let method = "quick";
    let quick = null;
    let done = false;
    const embedded = hostWindows().length > 0;
    if (embedded) robloxPageButton.hidden = false;
    robloxPageButton.addEventListener("click", () => {
      notifyHosts({ type: "blox-open-login" });
    });
    // A sign-in on the proxied Roblox login page lands in the Scramjet cookie
    // jar on this origin. Watch it so the panel closes when that sign-in works.
    let jarTimer = null;
    if (embedded) {
      jarTimer = setInterval(async () => {
        if (done) return;
        try {
          const proxied = await proxySession();
          if (!proxied) return;
          if (await trySession(proxied, false)) finish();
        } catch {}
      }, 2000);
    }

    const stopQuick = (cancel) => {
      if (!quick) return;
      const current = quick;
      quick = null;
      if (current.timer) clearInterval(current.timer);
      if (current.blobUrl) URL.revokeObjectURL(current.blobUrl);
      if (cancel && current.code) void postJson(QUICK_LOGIN_CANCEL, { code: current.code }, false).catch(() => {});
    };

    const finish = () => {
      if (done) return;
      done = true;
      if (jarTimer) { clearInterval(jarTimer); jarTimer = null; }
      stopQuick(false);
      shade.remove();
      notifyParentSignedIn();
      notifyHosts({ type: "blox-sound", name: "success" });
      resolve();
    };

    async function loadQuickQr(run) {
      try {
        const result = await upstream({ url: run.qrUrl, method: "GET", headers: [["accept", "image/*"]], body: null });
        if (quick !== run || result.status !== 200 || !result.body?.byteLength) return;
        const type = headerValue(result, "content-type") || "image/png";
        run.blobUrl = URL.createObjectURL(new Blob([result.body], { type }));
        qrEl.src = run.blobUrl;
        qrEl.hidden = false;
      } catch {}
    }

    async function redeemQuick(run) {
      try {
        const result = await postJson(LOGIN_URL, { ctype: "AuthToken", cvalue: run.code, password: run.privateKey });
        if (quick !== run) return;
        if (result.status === 200) {
          const saved = savedSession();
          if (saved && await trySession(saved, true)) { finish(); return; }
        }
        const data = responseJson(result);
        if (result.status === 200 && data?.twoStepVerificationData) {
          errorEl.textContent = "Roblox asked for 2-step verification. Press New code and try again.";
        } else {
          errorEl.textContent = authError(result, "Roblox did not finish the sign in. Press New code and try again.");
        }
        statusEl.textContent = "";
        newCodeBtn.disabled = false;
      } catch (error) {
        if (quick === run) errorEl.textContent = `Could not reach Roblox: ${error?.message || error}`;
      }
    }

    async function pollQuick(run) {
      if (quick !== run || run.busy || !run.code) return;
      run.busy = true;
      try {
        const result = await postJson(QUICK_LOGIN_STATUS, { code: run.code, privateKey: run.privateKey });
        if (quick !== run) return;
        if (result.status === 400) {
          stopQuick(false);
          statusEl.textContent = "This code expired. Press New code.";
          newCodeBtn.disabled = false;
          return;
        }
        if (result.status !== 200) {
          errorEl.textContent = authError(result, "Roblox could not check the code. Try again.");
          return;
        }
        const data = responseJson(result) || {};
        const state = String(data.status || "");
        if (state === "Validated") {
          if (run.timer) { clearInterval(run.timer); run.timer = null; }
          statusEl.textContent = "Approved. Signing you in…";
          errorEl.textContent = "";
          await redeemQuick(run);
        } else if (state === "UserLinked") {
          statusEl.textContent = `Code entered${data.accountName ? ` for ${data.accountName}` : ""}. Approve the sign in on your device.`;
        } else if (state === "Cancelled" || state === "CodeInvalid" || state === "Expired") {
          stopQuick(false);
          statusEl.textContent = "The Quick sign in was cancelled. Press New code.";
          newCodeBtn.disabled = false;
        }
      } catch (error) {
        if (quick === run) errorEl.textContent = `Could not reach Roblox: ${error?.message || error}`;
      } finally {
        run.busy = false;
      }
    }

    async function startQuickLogin() {
      stopQuick(true);
      const run = { code: "", privateKey: "", timer: null, blobUrl: "", qrUrl: "", busy: false };
      quick = run;
      codeEl.textContent = "…";
      qrEl.hidden = true;
      qrEl.removeAttribute("src");
      statusEl.textContent = "Creating a sign-in code…";
      errorEl.textContent = "";
      newCodeBtn.disabled = true;
      try {
        forgetSession();
        const created = await postJson(QUICK_LOGIN_CREATE, {});
        const data = responseJson(created);
        if (quick !== run) {
          if (created.status === 200 && data?.code) void postJson(QUICK_LOGIN_CANCEL, { code: String(data.code) }, false).catch(() => {});
          return;
        }
        if (created.status !== 200 || !data?.code || !data?.privateKey) {
          throw new Error(authError(created, "Roblox could not start Quick sign in."));
        }
        run.code = String(data.code);
        run.privateKey = String(data.privateKey);
        run.qrUrl = quickQrUrl(data);
        codeEl.textContent = formatQuickCode(run.code);
        statusEl.textContent = "Waiting for you to enter the code on your other device…";
        newCodeBtn.disabled = false;
        void loadQuickQr(run);
        run.timer = setInterval(() => { void pollQuick(run); }, 3000);
      } catch (error) {
        if (quick !== run) return;
        quick = null;
        codeEl.textContent = "—";
        statusEl.textContent = "";
        errorEl.textContent = error?.message || String(error);
        newCodeBtn.disabled = false;
      }
    }

    const showMethod = (next) => {
      if (next === method) return;
      method = next;
      for (const tab of tabs) tab.setAttribute("aria-selected", String(tab.dataset.method === next));
      for (const pane of panes) pane.hidden = pane.dataset.pane !== next;
      errorEl.textContent = "";
      if (next === "quick") void startQuickLogin();
      else stopQuick(true);
      if (next === "password") userInput.focus();
      if (next === "cookie") cookieInput.focus();
    };
    for (const tab of tabs) tab.addEventListener("click", () => showMethod(tab.dataset.method));
    newCodeBtn.addEventListener("click", () => { void startQuickLogin(); });

    passwordForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const username = userInput.value.trim();
      const password = passInput.value;
      passError.textContent = "";
      if (!username || !password) {
        passError.textContent = "Type your username and password.";
        (username ? passInput : userInput).focus();
        return;
      }
      passSubmit.disabled = true;
      try {
        forgetSession();
        const result = await postJson(LOGIN_URL, { ctype: "Username", cvalue: username, password });
        const data = responseJson(result);
        if (result.status === 200) {
          const saved = savedSession();
          if (saved && await trySession(saved, true)) { finish(); return; }
          if (data?.twoStepVerificationData) {
            passError.textContent = "Roblox asked for 2-step verification. Use Quick sign in instead.";
            passInput.value = "";
            passInput.focus();
            return;
          }
        }
        passError.textContent = authError(result, "Roblox did not sign you in.");
        passInput.value = "";
        passInput.focus();
      } catch (error) {
        passError.textContent = `Could not reach Roblox: ${error?.message || error}`;
      } finally {
        passSubmit.disabled = false;
      }
    });

    cookieInput.addEventListener("input", () => {
      cookieError.textContent = "";
      cookieInput.removeAttribute("aria-invalid");
    });
    cookieForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      cookieError.textContent = "";
      const pasted = cookieInput.value.trim().replace(/^\.ROBLOSECURITY=/, "");
      if (!pasted) {
        cookieError.textContent = "Paste your .ROBLOSECURITY cookie value.";
        cookieInput.focus();
        return;
      }
      if (!pasted.startsWith(SESSION_PREFIX)) {
        cookieError.textContent = "That isn't a .ROBLOSECURITY value.";
        cookieInput.setAttribute("aria-invalid", "true");
        cookieInput.focus();
        return;
      }
      cookieSubmit.disabled = true;
      try {
        if (await trySession(pasted, true)) { finish(); return; }
        cookieError.textContent = "Roblox rejected that session.";
      } catch (error) {
        forgetSession();
        cookieError.textContent = `Could not reach Roblox: ${error?.message || error}`;
      } finally {
        cookieSubmit.disabled = false;
      }
    });

    shade.querySelector('[data-action="back"]').addEventListener("click", () => {
      if (jarTimer) { clearInterval(jarTimer); jarTimer = null; }
      stopQuick(true);
      if (targetPlaceId) { location.assign(ROOT.href); return; }
      shade.remove();
      resolve();
    });

    document.body.append(shade);
    panel.scrollTop = 0;
    void startQuickLogin();
  });
}

// Use the session from the last sign in here first, then one left in the
// Scramjet browser. Asking for a session is the fallback.
async function ensureSession() {
  const saved = savedSession();
  const manual = localStorage.getItem(MANUAL_KEY) === "1";
  const proxied = await proxySession();
  const order = manual ? [saved, proxied] : [proxied, saved];
  for (const value of new Set(order.filter(Boolean))) {
    if (await trySession(value, value === saved && manual)) { notifyParentSignedIn(); return; }
  }
  return askForSession(saved !== null);
}

// ---- Launcher -----------------------------------------------------------------

const GAME_LINK = /roblox\.com\/(?:[a-z]{2}\/)?games\/([1-9]\d{0,18})/i;

function placeFromInput(text) {
  const value = text.trim();
  if (/^[1-9]\d{0,18}$/.test(value)) return value;
  return GAME_LINK.exec(value)?.[1] ?? null;
}

async function robloxJson(url) {
  const result = await upstream({ url, method: "GET", headers: [["accept", "application/json"]], body: null });
  // Roblox limits requests per IP, and the IP it sees is the Wisp server's.
  if (result.status === 429) throw new Error(`Roblox is rate-limiting the Wisp server (${WISP}). Try again in a minute, or open this page with ?wisp=<another server>.`);
  if (result.status !== 200) throw new Error(`Roblox answered HTTP ${result.status}`);
  return JSON.parse(new TextDecoder().decode(result.body));
}

function robloxGame(game) {
  return {
    placeId: String(game.rootPlaceId),
    universeId: game.universeId,
    name: game.name,
    creator: game.creatorName || game.creator || "",
    players: game.playerCount,
  };
}

async function withGameIcons(games) {
  if (!games.length) return [];
  const icons = await robloxJson(
    `https://thumbnails.roblox.com/v1/games/icons?universeIds=${games.map((game) => game.universeId).join(",")}&size=150x150&format=Webp&isCircular=false`,
  ).catch(() => ({ data: [] }));
  const iconOf = new Map((icons.data ?? []).map((icon) => [icon.targetId, icon.imageUrl]));
  return games.map(({ universeId, ...game }) => ({ ...game, icon: iconOf.get(universeId) }));
}

async function searchGamesPage(query, pageToken = "", sessionId = crypto.randomUUID()) {
  const token = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
  const search = await robloxJson(
    `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(query)}&sessionId=${encodeURIComponent(sessionId)}&pageType=all${token}`,
  );
  const games = (search.searchResults ?? [])
    .filter((group) => group.contentGroupType === "Game")
    .flatMap((group) => group.contents ?? [])
    .filter((game) => game.rootPlaceId && game.universeId)
    .slice(0, 40)
    .map(robloxGame);
  return { games: await withGameIcons(games), nextPageToken: typeof search.nextPageToken === "string" ? search.nextPageToken : "" };
}

// Auto-load the Roblox home catalog, the same sorts the Roblox home page shows.
async function exploreSortsPage(sessionId, pageToken = "") {
  const token = pageToken ? `&sortsPageToken=${encodeURIComponent(pageToken)}` : "";
  const explore = await robloxJson(`https://apis.roblox.com/explore-api/v1/get-sorts?sessionId=${encodeURIComponent(sessionId)}${token}`);
  const sorts = (Array.isArray(explore.sorts) ? explore.sorts : [])
    .filter((sort) => Array.isArray(sort.games) && sort.games.length)
    .sort((a, b) => Number(/^for[-_ ]?you/i.test(b.sortId || "") || /for you/i.test(b.sortDisplayName || "")) - Number(/^for[-_ ]?you/i.test(a.sortId || "") || /for you/i.test(a.sortDisplayName || "")));
  const nextPageToken = explore.nextPageToken || explore.nextSortsPageToken || explore.sortsPageToken || "";
  return { sorts, nextPageToken: typeof nextPageToken === "string" ? nextPageToken : "" };
}

async function sortGames(sort) {
  const seen = new Set();
  const games = [];
  for (const game of sort?.games ?? []) {
    if (!game || !game.rootPlaceId || !game.universeId) continue;
    const key = String(game.rootPlaceId);
    if (seen.has(key)) continue;
    seen.add(key);
    games.push(robloxGame(game));
  }
  return withGameIcons(games.slice(0, 24));
}

function play(placeId) {
  const url = new URL(location.href);
  url.search = `?placeId=${placeId}`;
  location.assign(url);
}

function gameItem(game) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  const cover = document.createElement("span");
  cover.className = "launcher-cover";
  if (game.icon) {
    const icon = document.createElement("img");
    icon.alt = "";
    icon.loading = "lazy";
    icon.src = game.icon;
    cover.append(icon);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "fallback";
    fallback.textContent = String(game.name || "?").trim().charAt(0).toUpperCase() || "?";
    cover.append(fallback);
  }
  const info = document.createElement("span");
  info.className = "launcher-info";
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = game.name;
  const meta = document.createElement("span");
  meta.className = "meta";
  meta.textContent = [game.creator, Number.isFinite(game.players) ? `${game.players.toLocaleString()} playing` : ""].filter(Boolean).join(" · ");
  info.append(name, meta);
  button.append(cover, info);
  button.addEventListener("click", () => play(game.placeId));
  item.append(button);
  return item;
}

function showLauncher() {
  document.getElementById("loading-overlay").hidden = true;
  const launcher = document.createElement("main");
  launcher.className = "launcher";
  launcher.innerHTML = `
    <aside class="launcher-banner" aria-label="Roblox sign in">
      <span class="launcher-mark"><img src="/roblox-logo.png" alt=""></span>
      <span class="launcher-banner-text"><strong>Sign in to Roblox</strong><small>Sign in to play games with your account. This banner closes when you are signed in.</small></span>
      <button type="button" class="launcher-signin">Sign in</button>
    </aside>
    <form role="search">
      <span class="launcher-search-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg></span>
      <input type="search" placeholder="Search games or paste a game link" aria-label="Search games or paste a game link" autocomplete="off" spellcheck="false">
      <button type="submit">Search</button>
    </form>
    <p class="launcher-status" role="status"></p>
    <div class="launcher-section-head"><h1 class="launcher-section-title">For You</h1></div>
    <ul class="launcher-games"></ul>`;
  const form = launcher.querySelector("form");
  const input = launcher.querySelector("input");
  signInBanner = launcher.querySelector(".launcher-banner");
  signInButton = launcher.querySelector(".launcher-signin");
  signInButton.addEventListener("click", () => { void askForSession(false); });
  refreshSignInButton();
  const status = launcher.querySelector(".launcher-status");
  const title = launcher.querySelector(".launcher-section-title");
  const list = launcher.querySelector(".launcher-games");
  const FEED_QUERIES = ["a", "e", "o", "obby", "simulator", "tycoon", "horror", "racing", "roleplay", "adventure"];
  let feed = null;
  let feedRun = 0;
  let loadingMore = false;
  let searchTimer = 0;
  function newFeed(mode, query = "") {
    return {
      mode, query, sessionId: crypto.randomUUID(), seen: new Set(), count: 0,
      sortQueue: [], sortToken: "", exploreDone: false,
      queryIndex: 0, searchTokens: new Map(), searchToken: "", done: false,
    };
  }
  function appendGames(games, active) {
    const fresh = [];
    for (const game of games) {
      const key = String(game?.placeId || "");
      if (!key || active.seen.has(key)) continue;
      active.seen.add(key);
      fresh.push(game);
    }
    if (fresh.length) list.append(...fresh.map(gameItem));
    active.count += fresh.length;
    return fresh.length;
  }
  async function loadFeedMore({ reset = false, mode = "recommended", query = "" } = {}) {
    if (reset) {
      feedRun += 1;
      feed = newFeed(mode, query);
      loadingMore = false;
      list.replaceChildren();
      title.textContent = mode === "search" ? `Results for “${query}”` : "For You";
      status.textContent = mode === "search" ? "Searching…" : "Loading games…";
    }
    if (!feed || feed.done || loadingMore) return;
    const active = feed;
    const run = feedRun;
    loadingMore = true;
    if (active.count) status.textContent = "Loading more games…";
    try {
      if (active.mode === "search") {
        const page = await searchGamesPage(active.query, active.searchToken, active.sessionId);
        if (run !== feedRun || feed !== active) return;
        appendGames(page.games, active);
        const next = page.nextPageToken && page.nextPageToken !== active.searchToken ? page.nextPageToken : "";
        if (!next || !page.games.length) active.done = true;
        else active.searchToken = next;
      } else {
        if (!active.exploreDone && !active.sortQueue.length) {
          const page = await exploreSortsPage(active.sessionId, active.sortToken);
          if (run !== feedRun || feed !== active) return;
          active.sortQueue = page.sorts;
          active.sortToken = page.nextPageToken;
          if (!active.sortToken) active.exploreDone = true;
        }
        let added = 0;
        while (active.sortQueue.length && added === 0) {
          const sort = active.sortQueue.shift();
          added = appendGames(await sortGames(sort), active);
          if (run !== feedRun || feed !== active) return;
        }
        if (!added && active.exploreDone) {
          while (active.queryIndex < FEED_QUERIES.length) {
            const broad = FEED_QUERIES[active.queryIndex];
            const token = active.searchTokens.get(broad) || "";
            const page = await searchGamesPage(broad, token, active.sessionId);
            if (run !== feedRun || feed !== active) return;
            added = appendGames(page.games, active);
            const next = page.nextPageToken && page.nextPageToken !== token ? page.nextPageToken : "";
            if (next) active.searchTokens.set(broad, next);
            else active.queryIndex += 1;
            if (added) break;
          }
        }
        if (!active.sortQueue.length && active.exploreDone && active.queryIndex >= FEED_QUERIES.length) active.done = true;
      }
      if (run !== feedRun || feed !== active) return;
      status.textContent = active.count
        ? (active.done ? "You reached the end of the list." : "")
        : (active.mode === "search" ? `No games found for “${active.query}”.` : "No games found.");
    } catch (error) {
      if (run === feedRun && feed === active) {
        status.textContent = active.mode === "search" ? `Search failed: ${error.message || error}` : "Could not load the game catalog. Search for a game instead.";
        active.done = true;
      }
    } finally {
      if (run === feedRun && feed === active) loadingMore = false;
    }
  }
  function runTypedSearch() {
    clearTimeout(searchTimer);
    const value = input.value.trim();
    if (!value) {
      if (feed?.mode !== "recommended") void loadFeedMore({ reset: true, mode: "recommended" });
      return;
    }
    if (placeFromInput(value)) {
      status.textContent = "Press Enter to open this game.";
      return;
    }
    void loadFeedMore({ reset: true, mode: "search", query: value });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(searchTimer);
    const place = placeFromInput(input.value);
    if (place) return play(place);
    const query = input.value.trim();
    void loadFeedMore({ reset: true, mode: query ? "search" : "recommended", query });
  });
  input.addEventListener("input", () => {
    clearTimeout(searchTimer);
    const value = input.value.trim();
    if (!value) {
      searchTimer = setTimeout(runTypedSearch, 220);
      return;
    }
    if (placeFromInput(value)) { status.textContent = "Press Enter to open this game."; return; }
    status.textContent = `Searching for “${value}”…`;
    searchTimer = setTimeout(runTypedSearch, 340);
  });
  const loadMoreOnScroll = () => {
    if (loadingMore || !feed || feed.done) return;
    const root = document.scrollingElement || document.documentElement;
    const scrollTop = Math.max(window.scrollY || 0, document.body.scrollTop || 0, root.scrollTop || 0);
    const scrollHeight = Math.max(document.body.scrollHeight || 0, root.scrollHeight || 0);
    if (window.innerHeight + scrollTop >= scrollHeight - 700) void loadFeedMore();
  };
  document.body.addEventListener("scroll", loadMoreOnScroll, { passive: true });
  window.addEventListener("scroll", loadMoreOnScroll, { passive: true });
  document.body.append(launcher);
  void loadFeedMore({ reset: true, mode: "recommended" });
  void watchSignedIn();
  input.focus({ preventScroll: true });
}

// ---- Boot ---------------------------------------------------------------------

const SW_WAIT_MS = 15000;
// Reloads in a row without a page load. A real reload clears this.
const SW_RELOADS_KEY = "blox.sw-reloads";
const MAX_SW_RELOADS = 2;

async function controlled() {
  if (!("serviceWorker" in navigator)) throw new Error("This browser has no service worker support.");
  await navigator.serviceWorker.register(new URL("sw.js", ROOT), { scope: ROOT.pathname, updateViaCache: "none" });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The service worker did not finish starting. Reload to try again.")), SW_WAIT_MS);
    navigator.serviceWorker.ready.then(() => { clearTimeout(timer); resolve(); }, (error) => { clearTimeout(timer); reject(error); });
  });
  if (!navigator.serviceWorker.controller) {
    // First visit: the worker claims this page once it activates. Give a slow
    // first start time to finish before asking for a reload.
    await new Promise((resolve) => {
      let timeout = 0;
      let poll = 0;
      const cleanup = () => { clearTimeout(timeout); clearInterval(poll); navigator.serviceWorker.removeEventListener("controllerchange", done); };
      const done = () => {
        if (!navigator.serviceWorker.controller) return;
        cleanup();
        resolve();
      };
      navigator.serviceWorker.addEventListener("controllerchange", done);
      poll = setInterval(done, 200);
      timeout = setTimeout(() => { cleanup(); resolve(); }, SW_WAIT_MS);
      done();
    });
  }
  if (!navigator.serviceWorker.controller) {
    // A reload of this page is in the worker's scope, so it is controlled at once.
    // Reload at most twice: if the worker still does not control the page, the
    // reloads did not help, and more of them would loop forever.
    let reloads = 0;
    try { reloads = Number(sessionStorage.getItem(SW_RELOADS_KEY)) || 0; } catch {}
    if (reloads < MAX_SW_RELOADS) {
      try { sessionStorage.setItem(SW_RELOADS_KEY, String(reloads + 1)); } catch {}
      location.reload();
      return new Promise(() => {});
    }
    throw new Error("The service worker did not take control of this page. Reload to try again.");
  }
  try { sessionStorage.removeItem(SW_RELOADS_KEY); } catch {}
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.body.append(script);
  });
}

// The engine prefers WebGPU when navigator.gpu exists, but the browser can
// still fail to give an adapter, or one without BC/ETC2 texture compression.
// The engine then stops with "Check the console and reload." Ask for WebGL
// instead on those machines so the game still starts.
async function ensureRenderer() {
  const url = new URL(location.href);
  if (url.searchParams.has("renderer")) return;
  // WebGPU starts fail on many machines (no adapter, no BC/ETC2 textures, or a
  // device that is lost right away). WebGL works on them, so use it by default.
  url.searchParams.set("renderer", "webgl");
  history.replaceState(history.state, "", url);
}

// Following a friend: presence names the place and the server (job id).
async function resolveFollowUser(userId) {
  const payload = new TextEncoder().encode(JSON.stringify({ userIds: [Number(userId)] })).buffer;
  const result = await upstream({
    url: "https://presence.roblox.com/v1/presence/users",
    method: "POST",
    headers: [["accept", "application/json"], ["content-type", "application/json"]],
    body: payload,
  });
  if (result.status === 429) throw new Error(`Roblox is rate-limiting the Wisp server (${WISP}). Try again in a minute.`);
  if (result.status !== 200) throw new Error(`Roblox presence answered HTTP ${result.status}`);
  const data = JSON.parse(new TextDecoder().decode(result.body));
  const presence = Array.isArray(data.userPresences) ? data.userPresences[0] : null;
  const place = presence ? String(presence.placeId || presence.rootPlaceId || "") : "";
  if (!presence || !/^[1-9]\d{0,18}$/.test(place) || (presence.userPresenceType !== undefined && presence.userPresenceType !== 2)) {
    throw new Error("Your friend is not in a game right now.");
  }
  const server = String(presence.gameId || "");
  return { placeId: place, serverId: /^[A-Za-z0-9-]{1,64}$/.test(server) ? server : null };
}

async function boot() {
  if (!window.crossOriginIsolated) {
    throw new Error("This page is not cross-origin isolated, so the engine cannot use shared memory.");
  }
  say("Connecting…");
  await controlled();
  await transport;
  installProxyShims(() => transport);
  let sessionChecked = false;
  const checkSession = async () => {
    if (sessionChecked) return;
    sessionChecked = true;
    say("Checking your Roblox session…");
    await ensureSession();
    notifyParentSignedIn();
  };
  if (!targetPlaceId && followUserId) {
    await checkSession();
    say("Looking up your friend…");
    const friend = await resolveFollowUser(followUserId);
    targetPlaceId = friend.placeId;
    joinServer = friend.serverId ? { placeId: targetPlaceId, serverId: friend.serverId } : null;
    try {
      const url = new URL(location.href);
      url.searchParams.delete("userId");
      url.searchParams.set("placeId", targetPlaceId);
      if (joinServer) url.searchParams.set("gameInstanceId", joinServer.serverId);
      history.replaceState(history.state, "", url);
    } catch {}
  }
  // The engine only joins experiences: without a place it logs "no startup
  // place id" and exits, so pick one here first.
  if (!targetPlaceId) return showLauncher();
  await ensureRenderer();
  await checkSession();
  say("Starting…");
  // What Roblox's WasmLoader.js leaves behind for WasmPlayer.js. channel null
  // keeps the engine on the production flags and channel.
  window.__wasmLoaderContext = { engineBase: ENGINE_BASE, channel: null, server: "prod" };
  await loadScript(`${ENGINE_BASE}/WasmPlayer.js`);
}

function showBootError(error) {
  const message = error?.message || String(error);
  say(message);
  const overlay = document.getElementById("loading-overlay");
  if (!overlay) return;
  if (document.querySelector(".launcher")) return;
  overlay.hidden = false;
  overlay.setAttribute("aria-busy", "false");
  overlay.classList.add("has-error");
  const panel = overlay.querySelector(".loading-error-panel");
  if (!panel) return;
  panel.hidden = false;
  const title = panel.querySelector("#loading-error-title");
  const text = panel.querySelector("#loading-error-message");
  const code = panel.querySelector("#loading-error-code");
  if (title) title.textContent = "Roblox could not start";
  if (text) text.textContent = message;
  if (code) code.textContent = "If this keeps happening, open the browser console for details.";
  const leave = panel.querySelector("#loading-error-leave");
  if (leave && !leave.dataset.bound) {
    leave.dataset.bound = "1";
    leave.addEventListener("click", () => { location.assign(ROOT.href); });
  }
}

boot().catch((error) => {
  console.error("[blox]", error);
  showBootError(error);
});
// A real reload starts the count again, so a page that loaded fine is not
// charged for reloads from an earlier failure.
window.addEventListener("load", () => {
  try { sessionStorage.removeItem(SW_RELOADS_KEY); } catch {}
});
