import express from "express";
import http from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { resolveMx } from "node:dns/promises";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { stompPath } from "@sysce/stomp/path";
import { uvPath } from "@titaniumnetwork-dev/ultraviolet";
import { server as wisp } from "@mercuryworkshop/wisp-js/server";
import { createBareServer } from "@tomphttp/bare-server-node";
import { createKyroCatalog, createOttaplayCatalog } from "./kyro-catalog.js";
import { createKyroProxy } from "./kyro-proxy.js";
import { createBloxHandler } from "./blox.js";
import { createWtWs } from "./wt-relay.mjs";
import { hasRustWispBinary, startRustWisp } from "./rust-wisp.js";
import { createVpnManager, loadVpnProfiles } from "./vpn.js";
import { dynamo } from "dynamo-proxy";
import { chat as duckChat } from "./lib/duckai.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const app = express();
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "0.0.0.0";
const defaultWispUrl = process.env.WISP_URL || "";
const kyroCloudUrl = process.env.KYRO_CLOUD_URL ? new URL(process.env.KYRO_CLOUD_URL) : null;
const kyroCatalog = createKyroCatalog({
  internalUrl: process.env.KYRO_INTERNAL_URL,
  launchTemplate: process.env.KYRO_LAUNCH_URL_TEMPLATE
});
const ottaplayCatalog = createOttaplayCatalog();
if (kyroCloudUrl && (kyroCloudUrl.protocol !== "https:" || kyroCloudUrl.username || kyroCloudUrl.password ||
    kyroCloudUrl.pathname !== "/" || kyroCloudUrl.search || kyroCloudUrl.hash)) {
  throw new Error("Polestar: KYRO_CLOUD_URL must be an HTTPS origin without credentials or a path");
}
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Polestar: PORT must be between 1 and 65535");
if (defaultWispUrl && !/^wss?:\/\//.test(defaultWispUrl)) throw new Error("Polestar: WISP_URL must use ws:// or wss://");
const dirOf = (specifier) => path.dirname(require.resolve(specifier));
const isGmshelfGamePath = (requestPath) => /^\/(?:seraph|truffled|ugs|ckv|covers)\//.test(requestPath);
const dynamoProxy = dynamo({ base: "/dynamo/", impersonate: false, turn: false });
let rustWisp = null;
let rustWispPromise = null;
const vpnProfiles = loadVpnProfiles();
const vpnManager = createVpnManager({ profiles: vpnProfiles });
// finalwisp is the default backend in Settings. Start it when the server boots
// or when a browser requests /wisp-rust/.
function ensureRustWisp() {
  if (rustWisp?.ready) return Promise.resolve(rustWisp);
  if (!rustWispPromise) {
    rustWispPromise = startRustWisp()
      .then((instance) => {
        rustWisp = instance;
        if (instance) console.log(`  Rust Wisp: finalwisp ready on 127.0.0.1:${instance.port} (${instance.socket ? "Unix socket" : "TCP"} tunnel)`);
        else console.log("  Rust Wisp: finalwisp binary is not available; wisp-js stays in use");
        return instance;
      })
      .catch((error) => { console.warn("Polestar: Rust Wisp failed to start:", error?.message || error); return null; })
      .finally(() => { rustWispPromise = null; });
  }
  return rustWispPromise;
}

app.disable("x-powered-by");
app.use((request, response, next) => {
  // The Kyro launcher runs in its own browser tab and uses WebRTC, so it must
  // not carry the proxy isolation headers (they would block remote game images).
  const requestPath = request.path;
  const isMainDocument = requestPath === "/" || requestPath === "/index.html";
  if (requestPath.startsWith("/kyro") || isGmshelfGamePath(requestPath) || requestPath === "/cloud.html") {
    // These run in a frame inside the isolated Polestar page. Credentialless COEP
    // lets the frame load under that policy and still fetch remote game assets.
    response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  } else if (!requestPath.startsWith("/otta/") && !requestPath.startsWith("/api/kyro/") && !requestPath.startsWith("/api/cloud/")) {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    // The main page loads the Hilltop Ads popunder script, which has no CORP
    // header. Credentialless COEP still isolates the page and lets it load.
    response.setHeader("Cross-Origin-Embedder-Policy", isMainDocument ? "credentialless" : "require-corp");
  }
  response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  next();
});

// Vendor libraries change only when the app is rebuilt, so browsers may keep
// them for 7 days. Files in public/ (app.js, kyro.js and the rest) stay on
// revalidate with maxAge 0.
const VENDOR_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const vendorStatic = (dir) => express.static(dir, { maxAge: VENDOR_CACHE_MS });
app.use("/scram/", vendorStatic(scramjetPath));
app.use("/stomp/", vendorStatic(stompPath));
app.use("/uv/", vendorStatic(uvPath));
app.use("/baremux/", vendorStatic(dirOf("@mercuryworkshop/bare-mux")));
app.use("/utils/", vendorStatic(dirOf("@mercuryworkshop/scramjet-utils")));
app.use("/controller/", vendorStatic(dirOf("@mercuryworkshop/scramjet-controller")));
app.use("/libcurl/", vendorStatic(dirOf("@mercuryworkshop/libcurl-transport")));
app.use("/epoxy/", vendorStatic(dirOf("@mercuryworkshop/epoxy-transport")));
app.use("/lucide/", vendorStatic(path.join(dirOf("lucide"), "..", "umd")));
app.use("/tabler/", vendorStatic(path.join(__dirname, "node_modules/@tabler/icons/icons/outline")));
app.use("/tabler-filled/", vendorStatic(path.join(__dirname, "node_modules/@tabler/icons/icons/filled")));
app.use("/fonts/geist/", vendorStatic(path.join(__dirname, "node_modules/geist/dist/fonts/geist-sans")));
app.get("/api/config", (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  // KYRO_INTERNAL_URL wins so the launcher always runs through the Polestar proxy when set.
  const kyroPrivate = Boolean(kyroCatalog);
  response.json({
    wispUrl: defaultWispUrl,
    rustWispAvailable: hasRustWispBinary(),
    kyroCloudUrl: kyroPrivate ? null : (kyroCloudUrl?.origin || null),
    kyroEnabled: Boolean(kyroCatalog || kyroCloudUrl),
    kyroPrivate,
    kyroLauncherUrl: kyroPrivate ? "/kyro/launcher.html" : null
  });
});
app.post("/api/wisp/rust", async (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!hasRustWispBinary()) return response.json({ available: false });
  const instance = await ensureRustWisp();
  response.json({ available: Boolean(instance?.ready) });
});
app.get("/api/vpn/profiles", (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.json({
    available: hasRustWispBinary(),
    defaultId: vpnProfiles[0]?.id || null,
    profiles: vpnManager.list()
  });
});
app.post("/api/vpn/connect", express.json({ limit: "4kb" }), async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!hasRustWispBinary()) return response.status(503).json({ ok: false, error: "Rust Wisp (finalwisp) is not installed on this server." });
  const id = typeof request.body?.id === "string" ? request.body.id : "";
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)) return response.status(400).json({ ok: false, error: "Choose a VPN server." });
  if (!vpnProfiles.some((profile) => profile.id === id)) return response.status(404).json({ ok: false, error: "That VPN server is not configured." });
  try {
    const result = await vpnManager.connect(id);
    response.json({ ok: true, ...result });
  } catch (error) {
    response.status(502).json({ ok: false, error: error?.message || "The VPN could not connect." });
  }
});
// Online count: each open Polestar tab sends its browser id every 20 seconds.
// An id counts as online while it was seen in the last 70 seconds.
const onlineClients = new Map();
const ONLINE_TTL_MS = 70_000;
function currentOnline(now = Date.now()) {
  for (const [id, seenAt] of onlineClients) {
    if (now - seenAt > ONLINE_TTL_MS) onlineClients.delete(id);
  }
  return onlineClients.size;
}
app.post("/api/presence", express.json({ limit: "1kb" }), (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const id = typeof request.body?.id === "string" ? request.body.id : "";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return response.status(400).json({ ok: false });
  onlineClients.set(id, Date.now());
  response.json({ ok: true, online: currentOnline() });
});
app.get("/api/ottaplay/games", async (_request, response) => {
  try {
    response.set("Cache-Control", "public, max-age=60").json({ games: await ottaplayCatalog() });
  } catch {
    response.status(502).json({ error: "Ottaplay catalog is unavailable. Try again later." });
  }
});

// ---------------------------------------------------------------------------
// Music: search, charts, streaming and lyrics through fixed upstream APIs.
// The browser only talks to this server, so CORS and COEP do not block audio.
// ---------------------------------------------------------------------------
const MUSIC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MUSIC_METING = "https://api.injahow.cn/meting/";
const MUSIC_FULL_RESOLVER = "https://api.qijieya.cn/meting/";
const DEEZER_US_CHART_PLAYLIST = "1313621735";
const NETEASE_US_CHART_ID = "60198";
const MUSIC_IMAGE_HOST = /^(?:(?:[a-z0-9-]+\.)*(?:dzcdn\.net|deezer\.com|music\.126\.net|126\.net|audius\.co|qijieya\.cn|resources\.tidal\.com|mzstatic\.com|audiusindex\.org|altego\.net|figment\.io|theblueprint\.xyz|staked\.cloud|monophonic\.digital|soundmaxx\.xyz|open-audio-validator\.com|audius-nodes\.com)|audius-content-\d+\.figment\.io|audius-creator-\d+\.theblueprint\.xyz|audius-\d+\.staked\.cloud)$/i;
const musicCache = new Map();
const musicDeezerNeteaseCache = new Map();
const musicDeezerNeteaseInflight = new Map();
const musicAudiusFallbackCache = new Map();
const musicTrackDurationCache = new Map();
const musicAudioUrlCache = new Map();
const musicAudioUrlInflight = new Map();
const musicWarmState = { active: 0, queue: [] };
const musicImageCache = new Map();
function musicClean(value) { return String(value == null ? "" : value).replace(/\s+/g, " ").trim(); }
const TIDAL_API = "https://openapi.tidal.com/v2";
const TIDAL_CLIENT_ID = String(process.env.TIDAL_CLIENT_ID || "").trim();
const TIDAL_CLIENT_SECRET = String(process.env.TIDAL_CLIENT_SECRET || "").trim();
const TIDAL_COUNTRY_CODE = /^[A-Z]{2}$/.test(String(process.env.TIDAL_COUNTRY_CODE || "US").trim().toUpperCase()) ? String(process.env.TIDAL_COUNTRY_CODE || "US").trim().toUpperCase() : "US";
const tidalConfigured = Boolean(TIDAL_CLIENT_ID && TIDAL_CLIENT_SECRET);
let tidalTokenCache = { token: "", expiresAt: 0 };
function musicImageUrl(raw) { const value = musicClean(raw); return /^https:\/\//i.test(value) ? "/api/music/image?url=" + encodeURIComponent(value) : ""; }
function withCover(track, candidates) {
  const urls = [];
  for (const raw of candidates) {
    const url = musicImageUrl(raw);
    if (url && !urls.includes(url)) urls.push(url);
  }
  track.cover = urls[0] || "";
  if (urls.length > 1) track.coverFallbacks = urls.slice(1, 7);
  return track;
}
function deezerCoverCandidates(album, artist) {
  const values = [];
  for (const name of ["cover_big", "cover_medium", "cover_xl", "cover"]) if (album && typeof album[name] === "string" && album[name]) values.push(album[name]);
  for (const name of ["picture_big", "picture_medium", "picture_small"]) if (artist && typeof artist[name] === "string" && artist[name]) values.push(artist[name]);
  return values;
}
function neteaseCoverCandidates(...rawValues) {
  const values = [];
  for (const raw of rawValues) {
    const value = musicClean(raw).replace(/^http:\/\//i, "https://");
    if (!/^https:\/\//i.test(value)) continue;
    try {
      const url = new URL(value);
      if (/^p\d+\.music\.126\.net$/i.test(url.hostname)) {
        for (const host of ["p1.music.126.net", "p4.music.126.net", url.hostname, "p2.music.126.net", "p3.music.126.net"]) {
          const variant = new URL(url.href);
          variant.hostname = host;
          values.push(variant.href);
        }
      } else {
        values.push(value);
      }
    } catch { values.push(value); }
  }
  return values;
}
function audiusCandidateRank(url) {
  try {
    const host = new URL(url).hostname;
    if (host === "v.monophonic.digital") return 0;
    if (/(?:figment\.io|theblueprint\.xyz|staked\.cloud)$/i.test(host)) return 1;
    if (/(?:open-audio-validator\.com|soundmaxx\.xyz)$/i.test(host)) return 9;
    return 3;
  } catch { return 5; }
}
function audiusCoverCandidates(track) {
  const artwork = track && track.artwork && typeof track.artwork === "object" ? track.artwork : {};
  const hash = typeof track?.cover_art_sizes === "string" ? track.cover_art_sizes : "";
  const values = [];
  for (const size of ["480x480", "1000x1000", "150x150"]) if (typeof artwork[size] === "string" && /^https:\/\//i.test(artwork[size])) values.push(artwork[size]);
  if (hash) {
    for (const mirror of Array.isArray(artwork.mirrors) ? artwork.mirrors : []) {
      if (typeof mirror === "string" && /^https:\/\//i.test(mirror)) values.push(`${mirror.replace(/\/+$/, "")}/content/${hash}/480x480.jpg`);
    }
  }
  const userArtwork = track && track.user && track.user.profile_picture;
  if (typeof userArtwork === "string" && /^https:\/\//i.test(userArtwork)) values.push(userArtwork);
  return values.map((url, index) => ({ url, index })).sort((first, second) => audiusCandidateRank(first.url) - audiusCandidateRank(second.url) || first.index - second.index).map(item => item.url);
}
const appleCoverCache = new Map();
const appleCoverInflight = new Map();
const appleLookupState = { active: 0, queue: [] };
function appleLookupLimit(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      appleLookupState.active += 1;
      Promise.resolve().then(task).then(resolve, reject).finally(() => {
        appleLookupState.active -= 1;
        const next = appleLookupState.queue.shift();
        if (next) next();
      });
    };
    if (appleLookupState.active < 6) run(); else appleLookupState.queue.push(run);
  });
}
function appleArtworkUrls(raw) {
  const value = musicClean(raw);
  if (!/^https:\/\/(?:[a-z0-9-]+\.)*mzstatic\.com\//i.test(value)) return [];
  const urls = [];
  for (const size of ["600x600bb", "1000x1000bb", "200x200bb"]) {
    const sized = value.replace(/\/\d+x\d+bb(\.(?:jpe?g|png|webp))(\?.*)?$/i, (_, extension, query) => `/${size}${extension}${query || ""}`);
    if (sized !== value) urls.push(sized);
  }
  urls.push(value);
  return [...new Set(urls)];
}
function appleTitleScore(appleTitle, title) {
  const first = musicNorm(appleTitle);
  const second = musicNorm(title);
  if (!first || !second) return 0;
  if (first === second) return 6;
  const firstCore = musicCoreTitle(appleTitle);
  const secondCore = musicCoreTitle(title);
  return firstCore && firstCore === secondCore ? 3 : 0;
}
function appleArtistScore(appleArtist, artist) {
  const first = musicNorm(appleArtist);
  const second = musicNorm(artist);
  if (!first || !second) return 0;
  if (first === second) return 6;
  if (first.includes(second) || second.includes(first)) return 4;
  const tokens = second.split(" ").filter(Boolean);
  const appleTokens = first.split(" ");
  const matched = tokens.filter(token => token.length > 1 && appleTokens.some(item => item === token || (token.length > 3 && (item.includes(token) || token.includes(item)))));
  return matched.length && matched.length === tokens.length ? 3 : 0;
}
async function appleMusicCoverUrls(title, artist) {
  const cleanTitle = musicClean(title);
  const cleanArtist = musicClean(artist);
  if (!cleanTitle || !cleanArtist || /^unknown artist$/i.test(cleanArtist)) return [];
  const key = `${musicNorm(cleanArtist)}|${musicNorm(cleanTitle)}`;
  const hit = appleCoverCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.urls;
  const inflight = appleCoverInflight.get(key);
  if (inflight) return inflight;
  const task = appleLookupLimit(async () => {
    let urls = [];
    try {
      const params = new URLSearchParams({ term: `${cleanArtist} ${cleanTitle}`.slice(0, 120), entity: "song", limit: "5", country: "US" });
      const data = await musicJson(`https://itunes.apple.com/search?${params}`, { timeout: 5000, headers: { accept: "application/json" } });
      let best = null;
      for (const item of Array.isArray(data?.results) ? data.results : []) {
        if (!item || !item.artworkUrl100) continue;
        const titleScore = appleTitleScore(item.trackName, cleanTitle);
        const artistScore = appleArtistScore(item.artistName, cleanArtist);
        if (!titleScore || !artistScore) continue;
        const score = titleScore + artistScore;
        if (!best || score > best.score) best = { score, artwork: item.artworkUrl100 };
      }
      if (best) urls = appleArtworkUrls(best.artwork);
      appleCoverCache.set(key, { urls, expires: Date.now() + (urls.length ? 7 * 24 * 60 * 60 * 1000 : 30 * 60 * 1000) });
    } catch {
      appleCoverCache.set(key, { urls: [], expires: Date.now() + 5 * 60 * 1000 });
    }
    if (appleCoverCache.size > 1200) appleCoverCache.delete(appleCoverCache.keys().next().value);
    return urls;
  });
  appleCoverInflight.set(key, task);
  try { return await task; } finally { appleCoverInflight.delete(key); }
}
async function enrichAppleCovers(tracks) {
  const list = Array.isArray(tracks) ? tracks : [];
  await Promise.all(list.map(async track => {
    if (!track || typeof track !== "object") return;
    const lookup = track.appleLookup && typeof track.appleLookup === "object" ? track.appleLookup : track;
    if (track.appleLookup) delete track.appleLookup;
    const appleUrls = await appleMusicCoverUrls(lookup.title, lookup.artist);
    if (!appleUrls.length) return;
    const existing = [track.cover, ...(Array.isArray(track.coverFallbacks) ? track.coverFallbacks : [])].filter(Boolean);
    const merged = [];
    for (const raw of [...appleUrls, ...existing]) {
      const url = raw.startsWith("/api/music/image?") ? raw : musicImageUrl(raw);
      if (url && !merged.includes(url)) merged.push(url);
    }
    if (!merged.length) return;
    track.cover = merged[0];
    if (merged.length > 1) track.coverFallbacks = merged.slice(1, 7); else delete track.coverFallbacks;
  }));
  return list;
}
async function musicBody(url, { timeout = 9000, headers = {} } = {}) {
  const response = await fetch(url, {
    headers: { "user-agent": MUSIC_UA, accept: "application/json, text/plain, */*", ...headers },
    redirect: "follow",
    signal: AbortSignal.timeout(timeout)
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return body;
}
async function musicJson(url, options = {}) {
  const body = await musicBody(url, options);
  if (!body.trim()) throw new Error("Empty response");
  return JSON.parse(body);
}
async function cachedMusic(key, ttl, loader) {
  const hit = musicCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await loader();
  musicCache.set(key, { value, expires: Date.now() + ttl });
  if (musicCache.size > 120) musicCache.delete(musicCache.keys().next().value);
  return value;
}
function deezerTrack(track) {
  if (!track || !track.id) return null;
  const title = musicClean(track.title || track.title_short);
  const artist = musicClean(track.artist && track.artist.name) || "Unknown artist";
  const duration = Math.max(0, Math.round(Number(track.duration) || 0));
  const streamParams = new URLSearchParams({ source: "deezer", id: String(track.id) });
  if (title) streamParams.set("title", title);
  if (artist && artist !== "Unknown artist") streamParams.set("artist", artist);
  if (duration > 0) streamParams.set("duration", String(duration));
  return withCover({
    id: String(track.id), source: "deezer", title: title || "Untitled",
    artist,
    album: musicClean(track.album && track.album.title),
    duration,
    stream: `/api/music/stream?${streamParams}`,
    link: track.link || `https://www.deezer.com/track/${track.id}`
  }, deezerCoverCandidates(track.album, track.artist));
}
function audiusTrack(track) {
  if (!track || !track.id) return null;
  const title = musicClean(track.title) || "Untitled";
  const artist = musicClean(track.user && track.user.name) || musicClean(track.artist) || "Unknown artist";
  const duration = Math.max(0, Math.round(Number(track.duration) || 0));
  const streamParams = new URLSearchParams({ source: "audius", id: String(track.id) });
  if (title) streamParams.set("title", title);
  if (artist && artist !== "Unknown artist") streamParams.set("artist", artist);
  if (duration > 0) streamParams.set("duration", String(duration));
  return withCover({
    id: String(track.id), source: "audius", title, artist,
    album: musicClean(track.album_name) || musicClean(track.genre),
    duration,
    stream: `/api/music/stream?${streamParams}`,
    link: "https://audius.co/"
  }, audiusCoverCandidates(track));
}
function neteaseTrack(song) {
  if (!song || !song.id) return null;
  const artists = Array.isArray(song.artists) ? song.artists : Array.isArray(song.ar) ? song.ar : [];
  const album = song.album || song.al || {};
  const ms = Number(song.duration ?? song.dt ?? 0);
  const title = musicClean(song.name) || "Untitled";
  const artist = artists.map(artist => musicClean(artist && artist.name)).filter(Boolean).join(", ") || "Unknown artist";
  const duration = ms > 10000 ? Math.round(ms / 1000) : Math.round(ms);
  const streamParams = new URLSearchParams({ source: "netease", id: String(song.id) });
  if (title) streamParams.set("title", title);
  if (artist && artist !== "Unknown artist") streamParams.set("artist", artist);
  if (duration > 0) streamParams.set("duration", String(duration));
  return withCover({
    id: String(song.id), source: "netease", title, artist,
    album: musicClean(album.name),
    duration,
    stream: `/api/music/stream?${streamParams}`,
    link: `https://music.163.com/song?id=${song.id}`
  }, neteaseCoverCandidates(album.picUrl, album.coverImgUrl));
}
function musicNorm(value) {
  return String(value == null ? "" : value).toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(?:feat|ft|featuring)\.?\s+.*$/iu, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ").trim();
}
function musicCoreTitle(value) {
  return musicNorm(String(value == null ? "" : value).replace(/\([^)]*\)|\[[^\]]*\]/g, " "));
}
function neteaseMatchScore(song, title, artist, duration) {
  if (!song || !song.id) return -1;
  const songTitle = musicClean(song.name);
  const titleKey = musicNorm(title);
  if (!songTitle || !titleKey) return -1;
  const fullMatch = musicNorm(songTitle) === titleKey;
  const coreKey = musicCoreTitle(title);
  const coreMatch = Boolean(coreKey) && musicCoreTitle(songTitle) === coreKey;
  if (!fullMatch && !coreMatch) return -1;
  const songArtists = (Array.isArray(song.artists) ? song.artists : []).map(item => item && item.name).filter(Boolean).join(" ");
  const songArtistKey = musicNorm(songArtists);
  const artistKey = musicNorm(artist);
  if (!songArtistKey || !artistKey) return -1;
  const artistMatch = songArtistKey === artistKey || songArtistKey.includes(artistKey) || artistKey.includes(songArtistKey) ||
    artistKey.split(" ").some(token => token.length > 2 && songArtistKey.includes(token));
  if (!artistMatch) return -1;
  const rawDuration = Number(song.duration ?? song.dt ?? 0);
  const songDuration = Math.round(rawDuration > 10000 ? rawDuration / 1000 : rawDuration);
  const diff = duration > 0 && songDuration > 0 ? Math.abs(songDuration - duration) : 0;
  if (duration > 0 && songDuration > 0 && diff > 10) return -1;
  return (fullMatch ? 4 : 2) + (songArtistKey === artistKey ? 3 : 2) + Math.max(0, 3 - Math.min(3, diff));
}
async function findNeteaseFullTrack(title, artist, duration) {
  if (!title || !artist) return "";
  const core = musicCoreTitle(title);
  const full = musicNorm(title);
  const queries = [];
  if (core) queries.push(`${core} ${artist}`);
  if (full && core !== full) queries.push(`${title} ${artist}`);
  queries.push(`${artist} ${core || title}`);
  const tried = new Set();
  for (const query of queries) {
    const key = query.toLowerCase();
    if (!query.trim() || tried.has(key)) continue;
    tried.add(key);
    try {
      const data = await musicJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(query)}&type=1&limit=12&offset=0`, { timeout: 6000, headers: { referer: "https://music.163.com/", cookie: "os=pc; appver=2.9.7" } });
      const songs = Array.isArray(data?.result?.songs) ? data.result.songs : [];
      let best = null;
      for (const song of songs) {
        const score = neteaseMatchScore(song, title, artist, duration);
        if (score <= 0) continue;
        const rawDuration = Number(song.duration ?? song.dt ?? 0);
        const songDuration = rawDuration > 10000 ? rawDuration / 1000 : rawDuration;
        const distance = duration > 0 ? Math.abs(songDuration - duration) : 0;
        if (!best || score > best.score || (score === best.score && distance < best.distance)) best = { id: String(song.id), score, distance };
      }
      if (best) return best.id;
    } catch {}
  }
  return "";
}
function cleanMusicAudioUrl(raw) {
  const value = musicClean(raw);
  if (!value) return "";
  try {
    const parsed = new URL(value);
    if (!/^https?:$/.test(parsed.protocol)) return "";
    if (!/(?:^|\.)music\.126\.net$/i.test(parsed.hostname)) return "";
    if (/^m\d+\.music\.126\.net$/i.test(parsed.hostname)) parsed.hostname = "m801.music.126.net";
    if (parsed.protocol === "http:") parsed.protocol = "https:";
    return parsed.href;
  } catch { return ""; }
}
const MUSIC_PREVIEW_URL = /(?:^|[\/_.-])(?:preview|previews|preview_url|30s|30sec|30-second|trial)(?:[\/_.-]|$)/i;
async function qijieyaAudioUrl(id, timeout) {
  try {
    const target = `${MUSIC_FULL_RESOLVER}?server=netease&type=url&id=${encodeURIComponent(id)}&br=320`;
    const res = await fetch(target, {
      headers: { "user-agent": MUSIC_UA, referer: "https://music.163.com/" },
      redirect: "manual",
      signal: AbortSignal.timeout(timeout)
    });
    let location = "";
    if (res.status >= 300 && res.status < 400) location = cleanMusicAudioUrl(res.headers.get("location"));
    else if (res.ok && /^audio\//i.test(res.headers.get("content-type") || "")) location = cleanMusicAudioUrl(res.url);
    try { await res.body?.cancel(); } catch {}
    return location;
  } catch { return ""; }
}
function musicStreamTotalBytes(headers) {
  const range = String(headers.get("content-range") || "");
  const total = /\/(\d+)\s*$/.exec(range);
  if (total) return Number(total[1]) || 0;
  const length = Number(headers.get("content-length") || 0);
  return Number.isFinite(length) && length > 0 ? length : 0;
}
function musicStreamIsFull(headers, expectedDuration, url) {
  if (MUSIC_PREVIEW_URL.test(String(url || ""))) return false;
  const seconds = Number(expectedDuration) || 0;
  const bytes = musicStreamTotalBytes(headers);
  if (seconds > 0 && bytes > 0) {
    // Full streams are at least about 96 kbps. A 30-second Deezer-style
    // preview is far smaller than a full track of the same length.
    if (bytes < Math.floor(seconds * 12000)) return false;
  }
  return true;
}
async function resolveMusicExpectedDuration(source, id) {
  const trackId = String(id || "");
  if (!trackId) return 0;
  const key = `${source}:${trackId}`;
  const hit = musicTrackDurationCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  let seconds = 0;
  try {
    if (source === "netease" && /^\d{1,15}$/.test(trackId)) {
      const data = await musicJson(`https://music.163.com/api/song/detail/?ids=%5B${trackId}%5D`, { timeout: 4000, headers: { referer: "https://music.163.com/" } });
      const song = Array.isArray(data?.songs) ? data.songs[0] : null;
      const ms = Number(song?.duration ?? song?.dt ?? 0);
      seconds = ms > 10000 ? Math.round(ms / 1000) : Math.round(ms);
    } else if (source === "deezer" && /^\d{1,15}$/.test(trackId)) {
      const data = await musicJson(`https://api.deezer.com/track/${trackId}`, { timeout: 4000 });
      seconds = Math.max(0, Math.round(Number(data?.duration) || 0));
    } else if (source === "audius" && /^[A-Za-z0-9_-]{1,48}$/.test(trackId)) {
      const data = await musicJson(`https://api.audius.co/v1/tracks/${encodeURIComponent(trackId)}`, { timeout: 4000 });
      seconds = Math.max(0, Math.round(Number(data?.data?.duration ?? data?.duration) || 0));
    }
  } catch {}
  musicTrackDurationCache.set(key, { value: seconds, expires: Date.now() + (seconds ? 30 * 60 * 1000 : 2 * 60 * 1000) });
  if (musicTrackDurationCache.size > 600) musicTrackDurationCache.delete(musicTrackDurationCache.keys().next().value);
  return seconds;
}
async function directNeteaseAudioUrl(id) {
  try {
    const res = await fetch(`https://music.163.com/api/song/enhance/player/url?id=${id}&ids=%5B${id}%5D&br=320000`, {
      headers: { "user-agent": MUSIC_UA, accept: "application/json", referer: "https://music.163.com/", cookie: "os=pc; appver=2.9.7" },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) { try { await res.body?.cancel(); } catch {} return ""; }
    const data = await res.json().catch(() => null);
    const item = Array.isArray(data?.data) ? data.data.find(entry => String(entry?.id) === String(id)) || data.data[0] : null;
    return item && Number(item.code) === 200 ? cleanMusicAudioUrl(item.url) : "";
  } catch { return ""; }
}
async function outerNeteaseAudioUrl(id) {
  try {
    const res = await fetch(`https://music.163.com/song/media/outer/url?id=${id}.mp3`, {
      headers: { "user-agent": MUSIC_UA, referer: "https://music.163.com/" },
      redirect: "manual",
      signal: AbortSignal.timeout(3000)
    });
    const location = res.status >= 300 && res.status < 400 ? cleanMusicAudioUrl(res.headers.get("location")) : "";
    try { await res.body?.cancel(); } catch {}
    return location;
  } catch { return ""; }
}
async function resolveNeteaseAudioUrl(id) {
  const songId = String(id || "");
  if (!/^\d{1,15}$/.test(songId)) return "";
  const cacheKey = `netease:${songId}`;
  const hit = musicAudioUrlCache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.url;
  const inflight = musicAudioUrlInflight.get(cacheKey);
  if (inflight) return inflight;
  const task = (async () => {
    // Resolve full NetEase audio. The stream endpoint checks the real total
    // byte length before sending audio, so a 30-second preview never plays.
    const attempts = [
      directNeteaseAudioUrl(songId),
      qijieyaAudioUrl(songId, 6000),
      outerNeteaseAudioUrl(songId)
    ];
    const winner = await Promise.any(attempts.map(promise => promise.then(url => {
      if (!url) throw new Error("No audio URL");
      return url;
    }))).catch(() => "");
    musicAudioUrlCache.set(cacheKey, { url: winner, expires: Date.now() + (winner ? 8 * 60 * 1000 : 45 * 1000) });
    if (musicAudioUrlCache.size > 600) musicAudioUrlCache.delete(musicAudioUrlCache.keys().next().value);
    return winner;
  })();
  musicAudioUrlInflight.set(cacheKey, task);
  try { return await task; } finally { musicAudioUrlInflight.delete(cacheKey); }
}
async function resolveDeezerNeteaseId(id, hints = {}) {
  const trackId = String(id || "");
  if (!/^\d{1,15}$/.test(trackId)) return "";
  const hit = musicDeezerNeteaseCache.get(trackId);
  if (hit && hit.expires > Date.now()) return hit.value;
  const inflight = musicDeezerNeteaseInflight.get(trackId);
  if (inflight) return inflight;
  const task = (async () => {
    let title = musicClean(hints.title).slice(0, 120);
    let artist = musicClean(hints.artist).slice(0, 120);
    let duration = Math.max(0, Math.round(Number(hints.duration) || 0));
    let neteaseId = title && artist ? await findNeteaseFullTrack(title, artist, duration) : "";
    if (!neteaseId && (!title || !artist)) {
      try {
        const data = await musicJson(`https://api.deezer.com/track/${trackId}`, { timeout: 5000 });
        if (data && data.id) {
          title = title || musicClean(data.title || data.title_short);
          artist = artist || musicClean(data.artist && data.artist.name);
          duration = duration || Math.max(0, Math.round(Number(data.duration) || 0));
          if (title && artist) neteaseId = await findNeteaseFullTrack(title, artist, duration);
        }
      } catch {}
    }
    musicDeezerNeteaseCache.set(trackId, { value: neteaseId, expires: Date.now() + (neteaseId ? 6 * 60 * 60 * 1000 : 2 * 60 * 1000) });
    if (musicDeezerNeteaseCache.size > 500) musicDeezerNeteaseCache.delete(musicDeezerNeteaseCache.keys().next().value);
    return neteaseId;
  })();
  musicDeezerNeteaseInflight.set(trackId, task);
  try { return await task; } finally { musicDeezerNeteaseInflight.delete(trackId); }
}
async function resolveMusicAudiusFallback(source, id, hints = {}) {
  const trackId = String(id || "");
  if (!/^\d{1,15}$/.test(trackId)) return null;
  const cacheKey = `${source}:${trackId}`;
  const hit = musicAudiusFallbackCache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.value ? { target: `https://api.audius.co/v1/tracks/${encodeURIComponent(hit.value)}/stream`, kind: "full" } : null;
  let title = musicClean(hints.title).slice(0, 120);
  let artist = musicClean(hints.artist).slice(0, 120);
  let duration = Math.max(0, Math.round(Number(hints.duration) || 0));
  if (!title || !artist) {
    try {
      if (source === "netease") {
        const data = await musicJson(`https://music.163.com/api/song/detail/?ids=%5B${trackId}%5D`, { timeout: 5000, headers: { referer: "https://music.163.com/" } });
        const song = Array.isArray(data?.songs) ? data.songs[0] : null;
        if (song) {
          title = title || musicClean(song.name);
          artist = artist || (Array.isArray(song.artists) ? song.artists : []).map(item => musicClean(item && item.name)).filter(Boolean).join(", ");
          const ms = Number(song.duration) || 0;
          duration = duration || (ms > 10000 ? Math.round(ms / 1000) : Math.round(ms));
        }
      } else {
        const data = await musicJson(`https://api.deezer.com/track/${trackId}`, { timeout: 5000 });
        if (data && data.id) {
          title = title || musicClean(data.title || data.title_short);
          artist = artist || musicClean(data.artist && data.artist.name);
          duration = duration || Math.max(0, Math.round(Number(data.duration) || 0));
        }
      }
    } catch {}
  }
  let audiusId = "";
  if (title && artist) {
    const queries = [`${title} ${artist}`, `${artist} ${title}`];
    const tried = new Set();
    for (const query of queries) {
      const key = query.toLowerCase();
      if (!query.trim() || tried.has(key)) continue;
      tried.add(key);
      try {
        const data = await musicJson(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=10`, { timeout: 6000 });
        let best = null;
        for (const item of Array.isArray(data?.data) ? data.data : []) {
          if (!item || !item.id) continue;
          const score = neteaseMatchScore({ id: item.id, name: item.title, artists: [{ name: item.user && item.user.name ? item.user.name : item.artist || "" }], duration: Number(item.duration) || 0 }, title, artist, duration);
          if (score <= 0) continue;
          const distance = duration > 0 ? Math.abs((Number(item.duration) || 0) - duration) : 0;
          if (!best || score > best.score || (score === best.score && distance < best.distance)) best = { id: String(item.id), score, distance };
        }
        if (best) { audiusId = best.id; break; }
      } catch {}
    }
  }
  musicAudiusFallbackCache.set(cacheKey, { value: audiusId, expires: Date.now() + (audiusId ? 6 * 60 * 60 * 1000 : 2 * 60 * 1000) });
  if (musicAudiusFallbackCache.size > 500) musicAudiusFallbackCache.delete(musicAudiusFallbackCache.keys().next().value);
  return audiusId ? { target: `https://api.audius.co/v1/tracks/${encodeURIComponent(audiusId)}/stream`, kind: "full" } : null;
}
function musicWarmLimit(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      musicWarmState.active += 1;
      Promise.resolve().then(task).then(resolve, reject).finally(() => {
        musicWarmState.active -= 1;
        const next = musicWarmState.queue.shift();
        if (next) next();
      });
    };
    if (musicWarmState.active < 2) run(); else musicWarmState.queue.push(run);
  });
}
async function warmTrackStream(track) {
  if (!track || !track.id) return;
  try {
    if (track.source === "netease") {
      await resolveNeteaseAudioUrl(track.id);
    } else if (track.source === "deezer") {
      const neteaseId = await resolveDeezerNeteaseId(track.id, { title: track.title, artist: track.artist, duration: track.duration });
      if (neteaseId) await resolveNeteaseAudioUrl(neteaseId);
    }
  } catch {}
}
function warmChartStreams(tracks) {
  const seen = new Set();
  for (const track of tracks || []) {
    if (!track || !track.id) continue;
    const key = `${track.source}:${track.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    musicWarmLimit(() => warmTrackStream(track)).catch(() => {});
  }
}
async function searchNeteaseTracks(query, limit) {
  const data = await musicJson(`https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(query)}&type=1&limit=${limit}&offset=0`, { headers: { referer: "https://music.163.com/", cookie: "os=pc; appver=2.9.7" } });
  return (data?.result?.songs || []).map(neteaseTrack).filter(Boolean).slice(0, limit);
}
async function fetchNeteaseChart(limit = 20) {
  const data = await musicJson(`https://music.163.com/api/v6/playlist/detail?id=${NETEASE_US_CHART_ID}&n=${limit}`, { headers: { referer: "https://music.163.com/", cookie: "os=pc; appver=2.9.7" } });
  const tracks = Array.isArray(data?.playlist?.tracks) ? data.playlist.tracks : [];
  if (!tracks.length) throw new Error("No chart tracks");
  return tracks.slice(0, limit).map(neteaseTrack).filter(Boolean);
}
async function fetchDeezerUsChart(limit = 20) {
  const data = await musicJson(`https://api.deezer.com/playlist/${DEEZER_US_CHART_PLAYLIST}/tracks?limit=${limit}`, { timeout: 8000 });
  const tracks = (data?.data || []).map(deezerTrack).filter(Boolean).slice(0, limit);
  if (!tracks.length) throw new Error("No US chart tracks");
  return tracks;
}
function deezerArtistSummary(artist) {
  if (!artist || !artist.id) return null;
  const name = musicClean(artist.name) || "Unknown artist";
  const summary = {
    id: String(artist.id), name,
    fans: Math.max(0, Number(artist.nb_fan) || 0),
    albums: Math.max(0, Number(artist.nb_album) || 0),
    link: typeof artist.link === "string" && /^https:\/\/(?:www\.)?deezer\.com\//i.test(artist.link) ? artist.link : `https://www.deezer.com/artist/${artist.id}`
  };
  return withCover(summary, [artist.picture_xl, artist.picture_big, artist.picture_medium, artist.picture_small, artist.cover]);
}
async function fetchDeezerChartArtists(limit = 14) {
  const data = await musicJson(`https://api.deezer.com/chart/0/artists?limit=${limit}`, { timeout: 8000 });
  return (Array.isArray(data?.data) ? data.data : []).map(deezerArtistSummary).filter(Boolean).slice(0, limit);
}
function artistNameScore(candidate, name) {
  const left = musicNorm(candidate);
  const right = musicNorm(name);
  if (!left || !right) return 0;
  if (left === right) return 10;
  if (left.includes(right) || right.includes(left)) return 6;
  const tokens = right.split(" ").filter(token => token.length > 1);
  if (!tokens.length) return 0;
  const leftTokens = left.split(" ");
  const hits = tokens.filter(token => leftTokens.includes(token)).length;
  return hits && hits >= Math.ceil(tokens.length * 0.6) ? 3 : 0;
}
async function deezerArtistPage(name, id) {
  let artistId = /^\d{1,15}$/.test(String(id || "")) ? String(id) : "";
  let summary = null;
  if (artistId) {
    const info = await musicJson(`https://api.deezer.com/artist/${artistId}`, { timeout: 7000 });
    summary = deezerArtistSummary(info);
  } else {
    const search = await musicJson(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=10`, { timeout: 7000 });
    let best = null;
    for (const item of Array.isArray(search?.data) ? search.data : []) {
      const score = artistNameScore(item && item.name, name);
      if (!score) continue;
      if (!best || score > best.score) best = { score, item };
    }
    if (!best) return null;
    artistId = String(best.item.id);
    summary = deezerArtistSummary(best.item);
  }
  if (!summary) return null;
  let tracks = [];
  try {
    const top = await musicJson(`https://api.deezer.com/artist/${artistId}/top?limit=20`, { timeout: 8000 });
    tracks = (Array.isArray(top?.data) ? top.data : []).map(deezerTrack).filter(Boolean).slice(0, 20);
    await enrichAppleCovers(tracks);
  } catch {}
  if (!tracks.length && !summary.cover) return null;
  return { artist: summary, tracks };
}
app.get("/api/music/artist", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const id = musicClean(request.query.id).slice(0, 20);
  const name = musicClean(request.query.name).slice(0, 120);
  if (!name && !/^\d{1,15}$/.test(id)) return response.status(400).json({ error: "Missing artist name." });
  try {
    const data = await cachedMusic(`artist:${id || name.toLowerCase()}`, 10 * 60 * 1000, async () => {
      const page = await deezerArtistPage(name, id);
      if (!page) throw new Error("Artist not found");
      return page;
    });
    response.json(data);
  } catch {
    response.status(404).json({ error: "This artist could not be loaded." });
  }
});
async function tidalAccessToken() {
  if (!tidalConfigured) throw new Error("TIDAL is not configured");
  if (tidalTokenCache.token && tidalTokenCache.expiresAt > Date.now()) return tidalTokenCache.token;
  const credentials = Buffer.from(`${TIDAL_CLIENT_ID}:${TIDAL_CLIENT_SECRET}`).toString("base64");
  const response = await fetch("https://auth.tidal.com/v1/oauth2/token", {
    method: "POST",
    headers: { authorization: `Basic ${credentials}`, "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(9000)
  });
  if (!response.ok) throw new Error(`TIDAL token HTTP ${response.status}`);
  const data = await response.json().catch(() => null);
  if (!data || typeof data.access_token !== "string" || !data.access_token) throw new Error("TIDAL token response was invalid");
  const lifetime = Math.max(60, Number(data.expires_in) || 3600);
  tidalTokenCache = { token: data.access_token, expiresAt: Date.now() + Math.max(30, lifetime - 60) * 1000 };
  return tidalTokenCache.token;
}
function tidalDuration(value) {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(String(value || ""));
  if (match) return (Number(match[1]) || 0) * 3600 + (Number(match[2]) || 0) * 60 + (Number(match[3]) || 0);
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number > 10000 ? number / 1000 : number) : 0;
}
function tidalArtworkCover(album, included) {
  const artworkData = album?.relationships?.coverArt?.data;
  const artworkRef = Array.isArray(artworkData) ? artworkData[0] : artworkData;
  if (!artworkRef) return "";
  const artwork = included.get(`artworks:${artworkRef.id}`);
  const files = Array.isArray(artwork?.attributes?.files) ? artwork.attributes.files : [];
  const image = files.find(file => file?.meta?.width === 480) || files.find(file => file?.meta?.width === 640) || files.find(file => file?.meta?.width === 320) || files.find(file => file?.type?.startsWith?.("image/")) || files[0];
  return musicImageUrl(image?.href);
}
function tidalTrack(track, included) {
  if (!track || !track.id || !track.attributes) return null;
  const attributes = track.attributes;
  const artistRefs = Array.isArray(track.relationships?.artists?.data) ? track.relationships.artists.data : [];
  const artist = artistRefs.map(ref => musicClean(included.get(`artists:${ref.id}`)?.attributes?.name)).filter(Boolean).join(", ");
  const albumRefs = Array.isArray(track.relationships?.albums?.data) ? track.relationships.albums.data : [];
  const album = included.get(`albums:${albumRefs[0]?.id}`);
  const link = (Array.isArray(attributes.externalLinks) ? attributes.externalLinks : []).find(item => item?.meta?.type === "TIDAL_SHARING" && /^https:\/\//i.test(item.href || ""))?.href || `https://tidal.com/browse/track/${encodeURIComponent(track.id)}`;
  return {
    id: String(track.id), source: "tidal", title: musicClean(attributes.title) || "Untitled",
    artist: artist || "Unknown artist", album: musicClean(album?.attributes?.title),
    cover: tidalArtworkCover(album, included), duration: tidalDuration(attributes.duration),
    stream: "", link, playable: false
  };
}
async function searchTidalTracks(query, limit) {
  if (!tidalConfigured) return [];
  const token = await tidalAccessToken();
  const url = new URL(`${TIDAL_API}/searchResults`);
  url.searchParams.set("filter[query]", query);
  url.searchParams.set("countryCode", TIDAL_COUNTRY_CODE);
  url.searchParams.append("include", "tracks");
  url.searchParams.append("include", "tracks.artists");
  url.searchParams.append("include", "tracks.albums.coverArt");
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.api+json" },
    signal: AbortSignal.timeout(9000)
  });
  if (!response.ok) throw new Error(`TIDAL HTTP ${response.status}`);
  const data = await response.json();
  const included = new Map((Array.isArray(data?.included) ? data.included : []).map(item => [`${item.type}:${item.id}`, item]));
  const first = Array.isArray(data?.data) ? data.data[0] : data?.data;
  const refs = Array.isArray(first?.relationships?.tracks?.data) ? first.relationships.tracks.data : [];
  return refs.map(ref => tidalTrack(included.get(`tracks:${ref.id}`), included)).filter(Boolean).slice(0, limit);
}
app.get("/api/music/charts", async (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  try {
    const data = await cachedMusic("music:charts", 10 * 60 * 1000, async () => {
      const [deezerResult, audiusResult, neteaseResult, artistsResult, playlistsResult] = await Promise.allSettled([
        fetchDeezerUsChart(20),
        musicJson("https://api.audius.co/v1/tracks/trending?limit=12").then(data => (data?.data || []).map(audiusTrack).filter(Boolean)),
        fetchNeteaseChart(20),
        fetchDeezerChartArtists(14),
        musicJson("https://api.deezer.com/chart/0/playlists?limit=6").then(data => Promise.all((data?.data || []).map(async item => {
          const id = String(item.id);
          let covers = [item.picture_big, item.picture_medium, item.picture_small];
          let lookupTitle = musicClean(item.title);
          let lookupArtist = "";
          try {
            const tracks = await musicJson(`https://api.deezer.com/playlist/${encodeURIComponent(id)}/tracks?limit=1`);
            const first = tracks?.data?.[0];
            const album = first?.album;
            if (album) covers = [album.cover_big, album.cover_medium, album.cover_small, ...covers];
            if (first) {
              lookupTitle = musicClean(first.title) || lookupTitle;
              lookupArtist = musicClean(first.artist && first.artist.name);
            }
          } catch {}
          const playlist = withCover({
            id, title: musicClean(item.title),
            count: Math.max(0, Number(item.nb_tracks) || 0), link: item.link || ""
          }, covers);
          playlist.appleLookup = { title: lookupTitle, artist: lookupArtist };
          return playlist;
        })).then(items => items.filter(item => item.id && item.title)))
      ]);
      const value = (result, fallback = []) => result.status === "fulfilled" ? result.value : fallback;
      const deezer = value(deezerResult);
      const audius = value(audiusResult);
      const netease = value(neteaseResult);
      const playlists = value(playlistsResult);
      const artists = value(artistsResult);
      if (!deezer.length && !audius.length && !netease.length) throw new Error("No music charts available");
      const warmTracks = [];
      for (let index = 0; index < 4; index += 1) {
        if (deezer[index]) warmTracks.push(deezer[index]);
        if (netease[index]) warmTracks.push(netease[index]);
      }
      setTimeout(() => warmChartStreams(warmTracks), 0);
      await Promise.allSettled([enrichAppleCovers(deezer), enrichAppleCovers(audius), enrichAppleCovers(netease), enrichAppleCovers(playlists)]);
      return { deezer, audius, netease, playlists, artists, updatedAt: Date.now() };
    });
    response.json(data);
  } catch {
    response.status(502).json({ error: "Music charts are unavailable right now." });
  }
});
app.get("/api/music/search", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const query = musicClean(request.query.q).slice(0, 120);
  if (!query) return response.status(400).json({ error: "Search for a song or artist." });
  const limit = Math.min(Math.max(Number.parseInt(request.query.limit, 10) || 12, 1), 20);
  try {
    const data = await cachedMusic(`search:${limit}:${query.toLowerCase()}`, 5 * 60 * 1000, async () => {
      const [deezerResult, audiusResult, neteaseResult, tidalResult] = await Promise.allSettled([
        musicJson(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`).then(data => (data?.data || []).map(deezerTrack).filter(Boolean)),
        musicJson(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${limit}`).then(data => (data?.data || []).map(audiusTrack).filter(Boolean)),
        searchNeteaseTracks(query, limit),
        searchTidalTracks(query, limit)
      ]);
      const value = result => result.status === "fulfilled" ? result.value : [];
      const deezer = value(deezerResult);
      const audius = value(audiusResult);
      const netease = value(neteaseResult);
      const tidal = value(tidalResult);
      if ([deezerResult, audiusResult, neteaseResult].every(result => result.status === "rejected") && !tidal.length) throw new Error("All music sources failed");
      const results = [...deezer, ...netease, ...tidal, ...audius];
      await enrichAppleCovers(results);
      return {
        results,
        sources: { deezer: deezer.length, audius: audius.length, netease: netease.length, tidal: tidal.length }
      };
    });
    response.json(data);
  } catch {
    response.status(502).json({ error: "Music search is unavailable right now." });
  }
});
app.get("/api/music/playlist", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const source = String(request.query.source || "deezer");
  const id = String(request.query.id || "");
  if (source !== "deezer" || !/^\d{1,15}$/.test(id)) return response.status(400).json({ error: "Unknown playlist." });
  try {
    const tracks = await cachedMusic(`playlist:deezer:${id}`, 10 * 60 * 1000, async () => {
      const data = await musicJson(`https://api.deezer.com/playlist/${id}/tracks?limit=30`);
      return enrichAppleCovers((data?.data || []).map(deezerTrack).filter(Boolean));
    });
    response.json({ tracks });
  } catch {
    response.status(502).json({ error: "This playlist could not be loaded." });
  }
});
app.get("/api/music/stream", async (request, response) => {
  const source = String(request.query.source || "");
  const id = String(request.query.id || "");
  const hints = {
    title: musicClean(request.query.title).slice(0, 120),
    artist: musicClean(request.query.artist).slice(0, 120),
    duration: Math.max(0, Math.round(Number(request.query.duration) || 0))
  };
  if (request.query.refresh && /^\d{1,15}$/.test(id)) {
    if (source === "netease") {
      musicAudioUrlCache.delete(`netease:${id}`);
      musicAudiusFallbackCache.delete(`netease:${id}`);
    } else if (source === "deezer") {
      const previous = musicDeezerNeteaseCache.get(id);
      if (previous && previous.value) musicAudioUrlCache.delete(`netease:${previous.value}`);
      musicDeezerNeteaseCache.delete(id);
      musicAudiusFallbackCache.delete(`deezer:${id}`);
    }
  }
  const attempts = [];
  let lazyFallback = null;
  let expectedDuration = hints.duration;
  if (!expectedDuration) expectedDuration = await resolveMusicExpectedDuration(source, id);
  try {
    if (source === "tidal") {
      return response.status(400).json({ error: "TIDAL catalog tracks open on TIDAL. Streaming is not available." });
    }
    if (source === "netease") {
      if (!/^\d{1,15}$/.test(id)) return response.status(400).json({ error: "Invalid track id." });
      const target = await resolveNeteaseAudioUrl(id);
      if (target) attempts.push({ target, referer: "https://music.163.com/", kind: "full" });
      lazyFallback = () => resolveMusicAudiusFallback("netease", id, { title: hints.title, artist: hints.artist, duration: expectedDuration || hints.duration });
    } else if (source === "audius") {
      if (!/^[A-Za-z0-9_-]{1,48}$/.test(id)) return response.status(400).json({ error: "Invalid track id." });
      attempts.push({ target: `https://api.audius.co/v1/tracks/${encodeURIComponent(id)}/stream`, kind: "full" });
    } else if (source === "deezer") {
      if (!/^\d{1,15}$/.test(id)) return response.status(400).json({ error: "Invalid track id." });
      const neteaseId = await resolveDeezerNeteaseId(id, hints);
      const target = neteaseId ? await resolveNeteaseAudioUrl(neteaseId) : "";
      if (target) attempts.push({ target, referer: "https://music.163.com/", kind: "full" });
      lazyFallback = () => resolveMusicAudiusFallback("deezer", id, { title: hints.title, artist: hints.artist, duration: expectedDuration || hints.duration });
    } else {
      return response.status(400).json({ error: "Unknown music source." });
    }
    if (!attempts.length && !lazyFallback) throw new Error("No full stream available");
    if (response.destroyed) return;
    let activeController = null;
    const abortActive = () => { try { activeController?.abort(); } catch {} };
    response.on("close", abortActive);
    const tryAttempt = async attempt => {
      activeController = new AbortController();
      const connectTimer = setTimeout(() => activeController.abort(), 9000);
      try {
        const headers = { "user-agent": MUSIC_UA, accept: "*/*" };
        if (attempt.referer) headers.referer = attempt.referer;
        if (request.headers.range) headers.range = request.headers.range;
        const candidate = await fetch(attempt.target, { headers, redirect: "follow", signal: activeController.signal });
        const type = String(candidate.headers.get("content-type") || "");
        if ((candidate.ok || candidate.status === 206) && /^(audio\/|application\/octet-stream|binary\/octet-stream|video\/mp4|video\/webm)/i.test(type)) {
          const finalUrl = candidate.url || attempt.target;
          if (musicStreamIsFull(candidate.headers, expectedDuration, finalUrl)) return { response: candidate, attempt };
          try { await candidate.body?.cancel(); } catch {}
          return null;
        }
        try { await candidate.body?.cancel(); } catch {}
      } catch {
        if (response.destroyed) throw new Error("Client closed");
      } finally {
        clearTimeout(connectTimer);
      }
      return null;
    };
    let upstream = null;
    let usedAttempt = null;
    for (const attempt of attempts) {
      const result = await tryAttempt(attempt);
      if (result) { upstream = result.response; usedAttempt = result.attempt; break; }
      if (response.destroyed) return;
    }
    if (!upstream && lazyFallback && !response.destroyed) {
      const fallbackAttempt = await lazyFallback();
      if (fallbackAttempt) {
        const result = await tryAttempt(fallbackAttempt);
        if (result) { upstream = result.response; usedAttempt = result.attempt; }
      }
    }
    if (!upstream || !usedAttempt) throw new Error("Music stream unavailable");
    const controller = activeController;
    response.status(upstream.status === 206 ? 206 : 200);
    for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) response.setHeader(name, value);
    }
    if (!response.getHeader("accept-ranges")) response.setHeader("accept-ranges", "bytes");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Polestar-Music-Stream", "full");
    if (request.method === "HEAD" || !upstream.body) { try { await upstream.body?.cancel(); } catch {} return response.end(); }
    const stream = Readable.fromWeb(upstream.body);
    stream.on("error", () => { try { response.destroy(); } catch {} });
    response.on("close", () => { try { stream.destroy(); controller?.abort(); } catch {} });
    stream.pipe(response);
  } catch {
    if (response.destroyed) return;
    if (!response.headersSent) response.status(502).json({ error: "This track could not be streamed right now." });
    else response.destroy();
  }
});
app.get("/api/music/image", async (request, response) => {
  const raw = String(request.query.url || "");
  let target;
  try { target = new URL(raw); } catch { return response.sendStatus(400); }
  if (target.protocol !== "https:" || !MUSIC_IMAGE_HOST.test(target.hostname)) return response.sendStatus(403);
  const cacheKey = target.href;
  const cached = musicImageCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    response.setHeader("Cache-Control", "public, max-age=86400");
    response.type(cached.type);
    return response.send(cached.data);
  }
  try {
    const headers = { "user-agent": MUSIC_UA, accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8" };
    if (/(?:^|\.)(?:dzcdn\.net|deezer\.com)$/i.test(target.hostname)) headers.referer = "https://www.deezer.com/";
    else if (/(?:^|\.)(?:music\.126\.net|126\.net|qijieya\.cn)$/i.test(target.hostname)) headers.referer = "https://music.163.com/";
    else if (/(?:^|\.)mzstatic\.com$/i.test(target.hostname)) headers.referer = "https://music.apple.com/";
    const upstream = await fetch(target, { headers, redirect: "follow", signal: AbortSignal.timeout(9000) });
    if (!upstream.ok) return response.sendStatus(404);
    const type = String(upstream.headers.get("content-type") || "");
    if (!type.startsWith("image/")) return response.sendStatus(502);
    const data = Buffer.from(await upstream.arrayBuffer());
    if (!data.length) return response.sendStatus(502);
    if (data.length < 5 * 1024 * 1024) {
      musicImageCache.set(cacheKey, { data, type, expires: Date.now() + 6 * 60 * 60 * 1000 });
      if (musicImageCache.size > 300) musicImageCache.delete(musicImageCache.keys().next().value);
    }
    response.setHeader("Cache-Control", "public, max-age=86400");
    response.type(type);
    response.send(data);
  } catch {
    response.sendStatus(502);
  }
});
// lrc.red: primary lyrics source. Their API asks for a User-Agent that names
// the app with a link and a contact address, and a credit link where shown.
const LRCRED_BASE = "https://lrc.red";
const LRCRED_UA = "Polestar/1.0 (https://github.com/skoopplayz/pole; your-github-email@example.com)";
const LRCLIB_UA = "Polestar/1.0 (https://github.com/skoopplayz/pole)";
function lrcRedHitScore(hit, title, artist, album, duration) {
  if (!hit || typeof hit.isrc !== "string" || !/^[A-Za-z0-9]{12}$/.test(hit.isrc)) return -1;
  const hitTitle = musicNorm(hit.title);
  const titleKey = musicNorm(title);
  if (!hitTitle || !titleKey) return -1;
  let score = 0;
  if (hitTitle === titleKey) score += 6;
  else if (musicCoreTitle(hit.title) && musicCoreTitle(hit.title) === musicCoreTitle(title)) score += 3;
  else if (hitTitle.includes(titleKey) || titleKey.includes(hitTitle)) score += 2;
  else return -1;
  const hitArtist = musicNorm(hit.artist);
  const artistKey = musicNorm(artist);
  if (artistKey) {
    if (hitArtist === artistKey) score += 5;
    else if (hitArtist.includes(artistKey) || artistKey.includes(hitArtist)) score += 3;
    else {
      const tokens = artistKey.split(" ").filter(token => token.length > 1);
      const hitTokens = hitArtist.split(" ");
      const shared = tokens.filter(token => hitTokens.includes(token)).length;
      if (!shared) return -1;
      if (shared >= Math.ceil(tokens.length * 0.5)) score += 2;
    }
  }
  const hitDuration = Number(hit.duration) || 0;
  if (duration > 0 && hitDuration > 0) {
    const diff = Math.abs(hitDuration - duration);
    if (diff <= 3) score += 4;
    else if (diff <= 8) score += 2;
    else if (diff > 20) score -= 2;
  }
  const hitAlbum = musicNorm(hit.album);
  const albumKey = musicNorm(album);
  if (albumKey && hitAlbum && (hitAlbum === albumKey || hitAlbum.includes(albumKey) || albumKey.includes(hitAlbum))) score += 1;
  return score;
}
async function lrcRedLyrics(track, artist, album, duration) {
  const query = [artist, track].filter(Boolean).join(" ").replace(/[\u2018\u2019\u02bc'`\u00b4]/g, "").replace(/\s+/g, " ").trim();
  if (!query) return null;
  const options = { timeout: 7000, headers: { "user-agent": LRCRED_UA, accept: "application/json" } };
  const result = await musicJson(`${LRCRED_BASE}/search.json?q=${encodeURIComponent(query)}`, options);
  const hits = Array.isArray(result && result.hits) ? result.hits : [];
  let best = null;
  let bestScore = 3;
  for (const hit of hits.slice(0, 25)) {
    const score = lrcRedHitScore(hit, track, artist, album, duration);
    if (score > bestScore) { bestScore = score; best = hit; }
  }
  if (!best) return null;
  const body = await musicBody(`${LRCRED_BASE}/s/${best.isrc}.lrc`, { timeout: 7000, headers: { "user-agent": LRCRED_UA, accept: "text/plain" } });
  const text = String(body || "").replace(/\r\n?/g, "\n").trim();
  if (!text) return null;
  if (/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(text)) return { synced: text, plain: "" };
  const plain = text.split("\n").filter(line => !/^\[(?:ti|ar|al|length|by|offset|re|ve|tool):/i.test(line.trim())).join("\n").trim();
  return plain ? { synced: "", plain } : null;
}
app.get("/api/music/lyrics", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const track = musicClean(request.query.track).slice(0, 120);
  const artist = musicClean(request.query.artist).slice(0, 120);
  const album = musicClean(request.query.album).slice(0, 120);
  const source = musicClean(request.query.source);
  const id = musicClean(request.query.id);
  const duration = Number(request.query.duration) || 0;
  if (!track && !id) return response.status(400).json({ error: "Missing track name." });
  const cacheKey = `lyrics:${track}|${artist}|${album}|${Math.round(duration)}|${source}|${id}`.toLowerCase();
  try {
    const data = await cachedMusic(cacheKey, 30 * 60 * 1000, async () => {
      let synced = "";
      let plain = "";
      let sourceName = "";
      let instrumental = false;
      if (track) {
        try {
          const hit = await lrcRedLyrics(track, artist, album, duration);
          if (hit) { synced = hit.synced; plain = hit.plain; sourceName = "lrc.red"; }
        } catch {}
      }
      // LRCLIB is the backup when lrc.red has no lyrics for the track.
      if (track && !synced && !plain) {
        const base = new URLSearchParams({ track_name: track });
        if (artist) base.set("artist_name", artist);
        if (album) base.set("album_name", album);
        if (duration > 0 && duration < 36000) base.set("duration", String(Math.round(duration)));
        try {
          const found = await musicJson(`https://lrclib.net/api/get?${base}`, { headers: { "user-agent": LRCLIB_UA } });
          if (found && (found.syncedLyrics || found.plainLyrics)) {
            synced = String(found.syncedLyrics || ""); plain = String(found.plainLyrics || ""); sourceName = "lrclib";
          } else if (found && found.instrumental) {
            instrumental = true; sourceName = "lrclib";
          }
        } catch {}
        if (!synced && !plain && !instrumental) {
          try {
            const search = new URLSearchParams({ track_name: track });
            if (artist) search.set("artist_name", artist);
            const list = await musicJson(`https://lrclib.net/api/search?${search}`, { headers: { "user-agent": LRCLIB_UA } });
            const match = Array.isArray(list) ? list.find(item => item && (item.syncedLyrics || item.plainLyrics)) : null;
            if (match) { synced = String(match.syncedLyrics || ""); plain = String(match.plainLyrics || ""); sourceName = "lrclib"; }
            else if (Array.isArray(list) && list.some(item => item && item.instrumental)) { instrumental = true; sourceName = "lrclib"; }
          } catch {}
        }
      }
      if (!synced && !plain && source === "netease" && /^\d{1,15}$/.test(id)) {
        try {
          const text = (await musicBody(`${MUSIC_METING}?server=netease&type=lrc&id=${id}`, { timeout: 3500 })).trim();
          if (text && !/^[\[{<]/.test(text)) {
            if (/\[\d{1,2}:\d{2}/.test(text)) synced = text; else plain = text;
            sourceName = "meting";
          }
        } catch {}
      }
      if (!synced && !plain && !instrumental) throw new Error("No lyrics found");
      return { syncedLyrics: synced, plainLyrics: plain, source: sourceName, instrumental };
    });
    response.json(data);
  } catch {
    response.status(404).json({ error: "No lyrics found for this track." });
  }
});
// Extra Cloud catalogs: wasm.rip games and the gmshelf repositories. The gmshelf
// files are proxied through this server so their HTML keeps a real text/html
// content type (jsDelivr serves it as text/plain).
const cloudCatalogCache = new Map();
async function cloudCatalog(id, load) {
  const now = Date.now();
  const cached = cloudCatalogCache.get(id);
  if (cached && cached.until > now) return cached.promise;
  const entry = { until: now + 10 * 60 * 1000, promise: load() };
  cloudCatalogCache.set(id, entry);
  try { return await entry.promise; }
  catch (error) { cloudCatalogCache.delete(id); throw error; }
}
function wasmripCatalog() {
  return cloudCatalog("wasmrip", async () => {
    const upstream = await fetch("https://wasm.rip/games.json", { headers: { Accept: "application/json", "User-Agent": "Polestar" }, signal: AbortSignal.timeout(20000) });
    if (!upstream.ok) throw new Error("wasm.rip catalog unavailable");
    const list = await upstream.json();
    if (!Array.isArray(list)) throw new Error("wasm.rip catalog is invalid");
    const safeUrl = (value) => {
      if (typeof value !== "string") return null;
      try {
        const url = new URL(value.replace(/^\/+/, ""), "https://wasm.rip/");
        return url.origin === "https://wasm.rip" ? url.href : null;
      } catch { return null; }
    };
    const coverFor = (value) => {
      const match = /^img\/([A-Za-z0-9_.-]+\.(?:png|jpe?g|webp|gif|svg))$/i.exec(String(value || "").replace(/^\/+/, ""));
      return match ? `/api/catalogs/wasmrip/cover/${match[1]}` : null;
    };
    return list.flatMap((game, index) => {
      if (!game || typeof game.name !== "string" || !game.name.trim()) return [];
      const url = safeUrl(game.gameUrl);
      if (!url) return [];
      return [{ id: `wasmrip-${game.id ?? index}`, name: game.name.trim(), cover: coverFor(game.imageUrl), url, labels: [game.porter, game.featured ? "featured" : ""].filter((label) => typeof label === "string" && label) }];
    });
  });
}
const GMSHELF_CATALOGS = [{ repo: "seraph", format: "list" }, { repo: "truffled", format: "list" }, { repo: "ugs", format: "list" }, { repo: "ckv", format: "object" }];
function gmshelfCatalog() {
  return cloudCatalog("gmshelf", async () => {
    const parts = await Promise.all(GMSHELF_CATALOGS.map(async ({ repo, format }) => {
      const upstream = await fetch(`https://cdn.jsdelivr.net/gh/gmshelf/${repo}@main/${repo}.json`, { headers: { Accept: "application/json", "User-Agent": "Polestar" }, signal: AbortSignal.timeout(20000) });
      if (!upstream.ok) throw new Error(`gmshelf/${repo} catalog unavailable`);
      const data = await upstream.json();
      const list = format === "object" ? (data && Array.isArray(data.games) ? data.games : []) : (Array.isArray(data) ? data : []);
      return list.flatMap((game, index) => {
        if (!game || typeof game.name !== "string" || typeof game.url !== "string") return [];
        const gamePath = game.url.startsWith("/") ? game.url : `/${game.url}`;
        if (!gamePath.startsWith(`/${repo}/`) || gamePath.split("/").includes("..")) return [];
        const cover = typeof game.img === "string" && game.img.startsWith("/covers/") ? game.img : null;
        return [{ id: `gmshelf-${repo}-${index}`, name: game.name.trim() || gamePath.split("/").pop(), cover, url: encodeURI(gamePath), labels: [repo, ...(Array.isArray(game.tags) ? game.tags.filter((tag) => typeof tag === "string") : [])] }];
      });
    }));
    return parts.flat();
  });
}
const cloudCatalogs = { wasmrip: wasmripCatalog, gmshelf: gmshelfCatalog };
app.get("/api/catalogs/:id", async (request, response) => {
  const load = Object.hasOwn(cloudCatalogs, request.params.id) ? cloudCatalogs[request.params.id] : null;
  if (!load) return response.sendStatus(404);
  try {
    response.set("Cache-Control", "public, max-age=300").json({ games: await load() });
  } catch (error) {
    console.error("Polestar catalog failed:", error && error.message);
    response.status(502).json({ error: "This game catalog is unavailable. Try again later." });
  }
});
app.get("/api/catalogs/wasmrip/cover/:name", async (request, response) => {
  const name = String(request.params.name || "");
  if (!/^[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp|gif|svg)$/i.test(name)) return response.sendStatus(400);
  try {
    const upstream = await fetch(`https://wasm.rip/img/${encodeURIComponent(name)}`, { headers: { Accept: "image/*", "User-Agent": "Polestar" }, signal: AbortSignal.timeout(15000) });
    if (!upstream.ok) return response.sendStatus(upstream.status === 404 ? 404 : 502);
    const bytes = Buffer.from(await upstream.arrayBuffer());
    response.set("Cache-Control", "public, max-age=86400").type(upstream.headers.get("content-type") || "image/png").send(bytes);
  } catch { response.sendStatus(502); }
});
const GMSHELF_REPOS = { seraph: "seraph", truffled: "truffled", ugs: "ugs", ckv: "ckv", covers: "ckv" };
const GMSHELF_TYPES = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", wasm: "application/wasm", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", ico: "image/x-icon", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", ttf: "font/ttf", woff: "font/woff", woff2: "font/woff2", xml: "application/xml", txt: "text/plain; charset=utf-8", data: "application/octet-stream", unityweb: "application/octet-stream", swf: "application/x-shockwave-flash" };
async function proxyGmshelfGame(request, response) {
  let decoded;
  try { decoded = decodeURIComponent(request.path); } catch { response.sendStatus(400); return; }
  if (decoded.includes("\0") || decoded.includes("\\") || decoded.split("/").includes("..")) { response.sendStatus(400); return; }
  const first = decoded.split("/")[1];
  const repo = Object.hasOwn(GMSHELF_REPOS, first) ? GMSHELF_REPOS[first] : null;
  if (!repo) return response.sendStatus(404);
  const upstream = await fetch(`https://cdn.jsdelivr.net/gh/gmshelf/${repo}@main${encodeURI(decoded)}`, { headers: { Accept: "*/*", "User-Agent": "Polestar" }, signal: AbortSignal.timeout(30000) });
  if (!upstream.ok) { response.status(upstream.status === 404 ? 404 : 502).end(); return; }
  const bytes = Buffer.from(await upstream.arrayBuffer());
  const ext = path.extname(decoded).slice(1).toLowerCase();
  response.set("Content-Type", GMSHELF_TYPES[ext] || upstream.headers.get("content-type") || "application/octet-stream");
  response.set("Cache-Control", "public, max-age=3600");
  response.send(bytes);
}
// Temporary mail for the built-in Kyro account creator (tempmail.ocilotx.com, with temp-mail.io and Guerrilla Mail as fallbacks).
const KYRO_OCILOTX_API = "https://tempmail.ocilotx.com/api";
const KYRO_TEMPMAIL_API = "https://api.internal.temp-mail.io/api/v3";
const KYRO_GUERRILLA_API = "https://api.guerrillamail.com/ajax.php";
const KYRO_MAIL_AGENT = "Mozilla/5.0 (compatible; Polestar Kyro)";
const kyroMailSessions = new Map();
function trimKyroMailSessions() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [key, value] of kyroMailSessions) {
    if (value.createdAt < cutoff) kyroMailSessions.delete(key);
  }
}
const kyroMailCode = (text) => {
  const match = String(text || "").match(/\b(\d{6})\b/);
  return match ? match[1] : null;
};
// Ocilotx sometimes lists domains that cannot receive mail (no MX record). A signup on such a
// domain never gets the code, so only pick domains that publish a mail server. Results are
// cached so the DNS lookup does not run for every signup.
const ocilotxDomainCache = new Map();
const OCILOTX_DOMAIN_CACHE_MS = 30 * 60 * 1000;
async function usableOcilotxDomains(domains) {
  const checked = await Promise.all(domains.map(async (domain) => {
    const now = Date.now();
    const cached = ocilotxDomainCache.get(domain);
    if (cached && cached.until > now) return cached.usable ? domain : null;
    let usable = true;
    try {
      usable = (await resolveMx(domain)).length > 0;
    } catch (error) {
      // Only a clear "no such mail record" answer rejects a domain. Other resolver errors
      // (offline host, blocked DNS) keep the domain so mail still works on restricted networks.
      if (["ENODATA", "ENOTFOUND", "ENODOMAIN", "NXDOMAIN"].includes(error && error.code)) usable = false;
    }
    ocilotxDomainCache.set(domain, { usable, until: now + OCILOTX_DOMAIN_CACHE_MS });
    return usable ? domain : null;
  }));
  return checked.filter(Boolean);
}
async function createOcilotxMail() {
  const response = await fetch(`${KYRO_OCILOTX_API}/domains`, {
    headers: { accept: "application/json", "user-agent": KYRO_MAIL_AGENT },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Temporary mail is unavailable.");
  const data = await response.json();
  const listed = Array.isArray(data && data.domains) ? data.domains.filter((name) => typeof name === "string" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(name)) : [];
  const domains = await usableOcilotxDomains(listed);
  if (!domains.length) throw new Error("Temporary mail did not return a usable address.");
  const domain = domains[Math.floor(Math.random() * domains.length)];
  const local = "kyro" + Math.random().toString(36).slice(2, 10);
  return { address: `${local}@${domain}`, provider: "ocilotx" };
}
async function ocilotxCode(address) {
  const response = await fetch(`${KYRO_OCILOTX_API}/inbox?email=${encodeURIComponent(address)}`, {
    headers: { accept: "application/json", "user-agent": KYRO_MAIL_AGENT },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Temporary mail is unavailable.");
  const data = await response.json();
  const messages = Array.isArray(data && data.emails) ? data.emails : [];
  for (const message of messages.slice(0, 8)) {
    const text = `${message.subject || ""} ${message.text || ""} ${String(message.html || "").replace(/<[^>]+>/g, " ")}`;
    const code = kyroMailCode(text);
    if (code) return { code, count: messages.length };
  }
  return { code: null, count: messages.length };
}
async function createTempMailIo() {
  const response = await fetch(`${KYRO_TEMPMAIL_API}/email/new`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "user-agent": KYRO_MAIL_AGENT },
    body: JSON.stringify({ min_name_length: 10, max_name_length: 10 }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Temporary mail is unavailable.");
  const data = await response.json();
  if (!data || !data.email) throw new Error("Temporary mail did not return an address.");
  return { address: data.email, provider: "tempmailio" };
}
async function kyroGuerrillaFetch(params) {
  const url = new URL(KYRO_GUERRILLA_API);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { "user-agent": KYRO_MAIL_AGENT }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Temporary mail is unavailable.");
  return response.json();
}
async function createGuerrillaMail() {
  const data = await kyroGuerrillaFetch({ f: "get_email_address", lang: "en" });
  if (!data || !data.email_addr || !data.sid_token) throw new Error("Temporary mail did not return an address.");
  return { address: data.email_addr, sid: data.sid_token, provider: "guerrilla" };
}
async function tempMailIoCode(address) {
  const response = await fetch(`${KYRO_TEMPMAIL_API}/email/${address}/messages`, {
    headers: { accept: "application/json", "user-agent": KYRO_MAIL_AGENT },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Temporary mail is unavailable.");
  const messages = await response.json();
  if (!Array.isArray(messages)) return { code: null, count: 0 };
  for (const message of messages.slice(0, 8)) {
    const text = `${message.subject || ""} ${message.body_text || ""} ${String(message.body_html || "").replace(/<[^>]+>/g, " ")}`;
    const code = kyroMailCode(text);
    if (code) return { code, count: messages.length };
  }
  return { code: null, count: messages.length };
}
async function guerrillaCode(sid) {
  const list = await kyroGuerrillaFetch({ f: "check_email", seq: "0", sid_token: sid });
  const messages = Array.isArray(list && list.list) ? list.list : [];
  for (const message of messages.slice(0, 6)) {
    if (String(message.mail_from || "").includes("guerrillamail")) continue;
    let code = kyroMailCode(`${message.mail_subject || ""} ${message.mail_excerpt || ""}`);
    if (!code && message.mail_id) {
      const full = await kyroGuerrillaFetch({ f: "fetch_email", email_id: String(message.mail_id), sid_token: sid });
      code = kyroMailCode(`${full.mail_subject || ""} ${String(full.mail_body || "").replace(/<[^>]+>/g, " ")}`);
    }
    if (code) return { code, count: messages.length };
  }
  return { code: null, count: messages.length };
}
app.post("/api/kyro/mail/session", async (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  try {
    trimKyroMailSessions();
    let mailbox;
    try {
      mailbox = await createOcilotxMail();
    } catch {
      try {
        mailbox = await createTempMailIo();
      } catch {
        mailbox = await createGuerrillaMail();
      }
    }
    const token = randomUUID();
    kyroMailSessions.set(token, { ...mailbox, createdAt: Date.now() });
    response.json({ address: mailbox.address, token });
  } catch (error) {
    response.status(502).json({ error: error.message || "Temporary mail is unavailable." });
  }
});
app.get("/api/kyro/mail/code", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const token = String(request.query.token || "");
  if (!token || token.length > 200) return response.status(400).json({ error: "A mail token is required." });
  const session = kyroMailSessions.get(token);
  if (!session) return response.status(404).json({ error: "Mail session expired." });
  try {
    trimKyroMailSessions();
    const result = session.provider === "ocilotx" ? await ocilotxCode(session.address) : session.provider === "guerrilla" ? await guerrillaCode(session.sid) : await tempMailIoCode(session.address);
    response.json(result);
  } catch (error) {
    response.status(502).json({ error: error.message || "Temporary mail is unavailable." });
  }
});
function readRequestBody(request, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const error = new Error("Request too large");
        error.status = 413;
        reject(error);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}
async function readJsonBody(request, limit) {
  try {
    const raw = await readRequestBody(request, limit);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    if (error && error.status === 413) throw error;
    return null;
  }
}
// AI chat, adapted from algebra2day/al-trashal-ai: free guest models from Obscurify.ai and TII Falcon Chat.
const AI_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const AI_OBSCURIFY_URL = "https://obscurify.ai/anon/chat/completions";
const AI_OBSCURIFY_REFERER = "https://obscurify.ai/";
const AI_FALCON_BASE = "https://chat.falconllm.tii.ae";
const AI_FALCON_PAGE = `${AI_FALCON_BASE}/anonymous-chat`;
const AI_FALCON_SIGNUP_URL = "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=AIzaSyAtl1fmlZD2zZ7tl__gnGn1tuVDSIv4wm0";
const AI_FALCON_SIGNIN_URL = `${AI_FALCON_BASE}/api/v1/auths/firebase-signin`;
const AI_FALCON_CHAT_URL = `${AI_FALCON_BASE}/api/chat/completions`;
const AI_FALCON_TOKEN_AGE = 5 * 60 * 60 * 1000;
const AI_MODELS = [
  { id: "goose-gpt-6-luna", name: "GPT-6 Luna", provider: "goose", providerName: "Duck AI", logo: "/duckduckgo-logo.svg", maker: "OpenAI", makerLogo: "/openai-logo.svg", upstream: "gpt-6-luna", vision: true, description: "Free OpenAI model on Duck.ai" },
  { id: "goose-claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "goose", providerName: "Duck AI", logo: "/duckduckgo-logo.svg", maker: "Anthropic", makerLogo: "/anthropic-logo.svg", upstream: "claude-haiku-5-5", vision: true, description: "Free Anthropic model on Duck.ai" },
  { id: "goose-gpt-5-4-mini", name: "GPT-5.4 Mini", provider: "goose", providerName: "Duck AI", logo: "/duckduckgo-logo.svg", maker: "OpenAI", makerLogo: "/openai-logo.svg", upstream: "gpt-5.4-mini", vision: true, description: "Free OpenAI model on Duck.ai" },
  { id: "goose-mistral-small", name: "Mistral Small 4", provider: "goose", providerName: "Duck AI", logo: "/duckduckgo-logo.svg", maker: "Mistral AI", makerLogo: "/mistral-logo.svg", upstream: "mistral-small-2603", description: "Free Mistral model on Duck.ai" },
  { id: "goose-gemma-4-31b", name: "Gemma 4 31B", provider: "goose", providerName: "Duck AI", logo: "/duckduckgo-logo.svg", maker: "Google", makerLogo: "/google-logo.svg", upstream: "tinfoil/gemma4-31b", vision: true, description: "Free Google model on Duck.ai" },
  { id: "goose-gpt-oss-120b", name: "GPT OSS 120B", provider: "goose", providerName: "Duck AI", logo: "/duckduckgo-logo.svg", maker: "OpenAI", makerLogo: "/openai-logo.svg", upstream: "tinfoil/gpt-oss-120b", description: "Free open OpenAI model on Duck.ai" },
  { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", provider: "obscurify", providerName: "Obscurify", logo: "/obscurify-logo.png", maker: "DeepSeek", makerLogo: "/deepseek-logo.svg", upstream: "deepseek/deepseek-v4-flash", description: "Free guest model · 30 messages per hour" },
  { id: "falcon-7b", name: "Falcon 7B", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon-h1-7b-instruct", description: "Falcon-H1 7B Instruct on Falcon Chat (TII)" },
  { id: "falcon-reasoning-7b", name: "Falcon Reasoning 7B", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon-h1r-7b", description: "Falcon-H1R 7B reasoning model on Falcon Chat (TII)" },
  { id: "falcon-intelligent-qa", name: "Falcon Intelligent QA", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon-intelligent-qa", description: "Falcon Intelligent QA on Falcon Chat (TII)" },
  { id: "falcon-emirati-7b", name: "Falcon Emirati 7B", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon-h1-7b-emirati", description: "Falcon-Emirati 7B on Falcon Chat (TII)" },
  { id: "falcon-vision-7b", name: "Falcon 3 Vision 7B", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon3-vision-7b-instruct", vision: true, description: "Falcon 3 Vision 7B on Falcon Chat (TII)" },
  { id: "falcon-arabic-3b", name: "Falcon Arabic 3B", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon-h1-arabic-3b-instruct", description: "Falcon-H1 Arabic 3B on Falcon Chat (TII)" },
  { id: "falcon-arabic-7b", name: "Falcon Arabic 7B", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon-h1-arabic-7b-instruct", description: "Falcon-H1 Arabic 7B on Falcon Chat (TII)" },
  { id: "falcon-arabic-34b", name: "Falcon Arabic 34B", provider: "falcon", providerName: "Falcon Chat", logo: "/falcon-logo.png", maker: "TII", makerLogo: "/falcon-logo.png", upstream: "falcon-h1-arabic-34b-instruct", description: "Falcon-H1 Arabic 34B on Falcon Chat (TII)" },
];
const AI_DEFAULT_MODEL = "goose-gpt-6-luna";
const aiFalcon = { token: "", tokenTime: 0, pending: null };
function aiSendNdjson(response, payload) {
  if (response.destroyed || response.writableEnded) return;
  try { response.write(`${JSON.stringify(payload)}\n`); } catch {}
}
function aiStartStream(response) {
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache, no-store, no-transform",
    "X-Accel-Buffering": "no",
    "X-Content-Type-Options": "nosniff"
  });
  if (typeof response.flushHeaders === "function") response.flushHeaders();
}
function aiStripThinking(text) {
  let value = String(text || "");
  const blocks = [
    /<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi,
    /<reasoning>[\s\S]*?<\/reasoning>/gi,
    /<analysis>[\s\S]*?<\/analysis>/gi,
    /<thought>[\s\S]*?<\/thought>/gi,
    /<\|begin_of_thought\|>[\s\S]*?<\|end_of_thought\|>/gi,
    /<\|channel>thought[\s\S]*?<channel\|>/gi
  ];
  let previous;
  do {
    previous = value;
    for (const pattern of blocks) value = value.replace(pattern, "");
  } while (value !== previous);
  return value.replace(/<think(?:ing)?>[\s\S]*$/i, "").replace(/<reasoning>[\s\S]*$/i, "").replace(/<thought>[\s\S]*$/i, "").trim();
}
function aiCleanImage(value) {
  if (typeof value !== "string") return "";
  const url = value.trim();
  // Only inline image data URLs, up to 8 MB each. Remote URLs are not fetched.
  if (url.length > 8_500_000) return "";
  if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(url)) return "";
  return url.replace(/\s+/g, "");
}
function aiNormalizeMessages(raw) {
  const list = Array.isArray(raw) ? raw : [];
  let messages = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const role = item.role === "assistant" || item.role === "system" ? item.role : "user";
    let content = typeof item.content === "string" ? item.content.replace(/\u0000/g, "").trim() : "";
    if (role === "assistant") content = aiStripThinking(content);
    const images = [];
    if (role === "user" && Array.isArray(item.images)) {
      for (const value of item.images.slice(0, 2)) {
        const url = aiCleanImage(value);
        if (url) images.push(url);
      }
    }
    if (!content && !images.length) continue;
    if (!content) content = "Look at the attached image.";
    if (content.length > 24000) content = content.slice(-24000);
    messages.push({ role, content, images });
  }
  while (messages.length > 0 && messages[0].role !== "user") messages.shift();
  messages = messages.slice(-40);
  let total = messages.reduce((sum, message) => sum + message.content.length, 0);
  while (total > 48000 && messages.length > 1) {
    total -= messages[0].content.length;
    messages.shift();
    while (messages.length > 0 && messages[0].role !== "user") {
      total -= messages[0].content.length;
      messages.shift();
    }
  }
  const lastUser = messages.map((message) => message.role).lastIndexOf("user");
  messages.forEach((message, index) => { if (index !== lastUser) message.images = []; });
  if (messages.length === 0 || messages[messages.length - 1].role !== "user") return null;
  return messages;
}
function aiGooseMessages(messages) {
  return messages.map((message) => {
    const role = message.role === "assistant" ? "assistant" : "user";
    if (message.role === "user" && message.images && message.images.length) {
      return {
        role,
        content: [
          { type: "text", text: message.content },
          ...message.images.map((url) => ({
            type: "image",
            image: url,
            mimeType: (url.match(/^data:(image\/[a-z0-9.+-]+);/i) || [])[1] || "image/png"
          }))
        ]
      };
    }
    return { role, content: message.content };
  });
}
function aiFalconMessages(messages) {
  return messages.map((message) => {
    if (message.role === "user" && message.images && message.images.length) {
      return {
        role: "user",
        content: [
          { type: "text", text: message.content },
          ...message.images.map((url) => ({ type: "image_url", image_url: { url } }))
        ]
      };
    }
    return { role: message.role, content: message.content };
  });
}
function aiUpstreamError(status, text, headers) {
  const raw = String(text || "").trim();
  let detail = "";
  try {
    const data = JSON.parse(raw);
    if (typeof data.error === "string") detail = data.error;
    else if (data.error && typeof data.error === "object") detail = data.error.message || JSON.stringify(data.error);
    else if (typeof data.message === "string") detail = data.message;
    else if (typeof data.detail === "string") detail = data.detail;
  } catch {}
  if (status === 429) {
    let hint = " Wait a few minutes and try again.";
    const retryAfter = headers && typeof headers.get === "function" ? headers.get("retry-after") : null;
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      const minutes = Math.max(1, Math.ceil(seconds / 60));
      hint = ` Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`;
    }
    return `Obscurify guest limit reached (30 messages per hour).${hint}`;
  }
  if (status === 401 || status === 403) return `Obscurify refused this request.${detail ? ` ${detail.slice(0, 160)}` : ""}`;
  if (detail) return `Obscurify error: ${detail.slice(0, 240)}`;
  return `Obscurify request failed (HTTP ${status}).`;
}
function aiFalconError(status, text) {
  let detail = "";
  try {
    const data = JSON.parse(String(text || "").trim());
    const raw = data.error !== undefined ? data.error : data.detail !== undefined ? data.detail : data.message;
    if (typeof raw === "string") detail = raw;
    else if (Array.isArray(raw)) detail = raw.map((item) => (item && item.msg ? item.msg : "")).filter(Boolean).join(", ");
    else if (raw && typeof raw === "object") detail = raw.message || JSON.stringify(raw);
  } catch {}
  if (status === 429) return "Falcon Chat free limit reached. Wait a few minutes and try again.";
  if (status === 401 || status === 403) return "Falcon Chat refused this request.";
  if (detail) return `Falcon Chat error: ${String(detail).slice(0, 240)}`;
  return `Falcon Chat request failed (HTTP ${status}).`;
}
async function aiRelayStream(upstream, onEvent) {
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const handleLine = (line) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload) return;
    if (payload === "[DONE]") { onEvent({ type: "done" }); return; }
    let parsed;
    try { parsed = JSON.parse(payload); } catch { return; }
    if (!parsed || typeof parsed !== "object") return;
    if (parsed.error) {
      const message = typeof parsed.error === "string" ? parsed.error : (parsed.error && parsed.error.message) || "The model returned an error.";
      onEvent({ type: "error", message });
      return;
    }
    if (typeof parsed.model === "string" && parsed.model) onEvent({ type: "model", name: parsed.model });
    const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : null;
    const delta = choice && choice.delta;
    if (delta && typeof delta.content === "string" && delta.content) onEvent({ type: "delta", text: delta.content });
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      handleLine(buffer.slice(0, newline).replace(/\r$/, ""));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handleLine(buffer.trim());
}
function aiFalconHeaders() {
  return { "Content-Type": "application/json", Origin: AI_FALCON_BASE, Referer: AI_FALCON_PAGE, "User-Agent": AI_USER_AGENT };
}
async function aiCreateFalconToken() {
  const signUp = await fetch(AI_FALCON_SIGNUP_URL, { method: "POST", headers: aiFalconHeaders(), body: JSON.stringify({ returnSecureToken: true }) });
  const anonymous = await signUp.json().catch(() => null);
  if (!signUp.ok || !anonymous || !anonymous.idToken) throw new Error("Falcon guest sign-up failed.");
  const signIn = await fetch(AI_FALCON_SIGNIN_URL, { method: "POST", headers: aiFalconHeaders(), body: JSON.stringify({ id_token: anonymous.idToken }) });
  const account = await signIn.json().catch(() => null);
  if (!signIn.ok || !account || !account.token) throw new Error("Falcon guest sign-in failed.");
  aiFalcon.token = account.token;
  aiFalcon.tokenTime = Date.now();
  return aiFalcon.token;
}
async function aiGetFalconToken(fresh = false) {
  if (!fresh && aiFalcon.token && Date.now() - aiFalcon.tokenTime < AI_FALCON_TOKEN_AGE) return aiFalcon.token;
  if (!aiFalcon.pending) aiFalcon.pending = aiCreateFalconToken().finally(() => { aiFalcon.pending = null; });
  return aiFalcon.pending;
}
function aiRequestFalcon(upstreamModel, messages, token, signal) {
  return fetch(AI_FALCON_CHAT_URL, {
    method: "POST",
    headers: { ...aiFalconHeaders(), Accept: "text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: upstreamModel, messages, stream: true }),
    signal
  });
}
async function aiHandleObscurify(response, model, messages) {
  const cleanMessages = messages.map(({ role, content }) => ({ role, content }));
  const controller = new AbortController();
  let clientClosed = false;
  const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 180000);
  if (timer.unref) timer.unref();
  response.on("close", () => { if (!response.writableEnded) { clientClosed = true; try { controller.abort(); } catch {} } });
  let upstream;
  try {
    upstream = await fetch(AI_OBSCURIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream", Origin: "https://obscurify.ai", Referer: AI_OBSCURIFY_REFERER, "User-Agent": AI_USER_AGENT },
      body: JSON.stringify({ messages: cleanMessages, model: model.upstream, stream: true }),
      signal: controller.signal
    });
  } catch (error) {
    clearTimeout(timer);
    if (clientClosed) return;
    console.error("[ai] request failed:", error && error.message);
    response.status(502).json({ error: "Could not reach Obscurify.ai. Try again." });
    return;
  }
  if (!upstream.ok) {
    let text = "";
    try { text = await upstream.text(); } catch {}
    clearTimeout(timer);
    if (clientClosed) return;
    const message = aiUpstreamError(upstream.status, text, upstream.headers);
    response.status(upstream.status === 429 ? 429 : 502).json({ error: message });
    return;
  }
  aiStartStream(response);
  let upstreamModel = "";
  let streamError = null;
  try {
    await aiRelayStream(upstream, (event) => {
      if (event.type === "delta") aiSendNdjson(response, { type: "delta", text: event.text });
      else if (event.type === "error") streamError = event.message;
      else if (event.type === "model") upstreamModel = event.name;
    });
  } catch (error) {
    if (!clientClosed) {
      console.error("[ai] stream error:", error && error.message);
      if (!streamError) streamError = "The connection to Obscurify stopped.";
    }
  }
  clearTimeout(timer);
  if (clientClosed) return;
  if (streamError) aiSendNdjson(response, { type: "error", message: String(streamError).slice(0, 240) });
  const doneName = upstreamModel && upstreamModel !== model.upstream ? upstreamModel : model.name;
  aiSendNdjson(response, { type: "done", model: doneName });
  if (!response.writableEnded) response.end();
}
async function aiHandleFalcon(response, model, messages) {
  const falconMessages = aiFalconMessages(messages);
  const controller = new AbortController();
  let clientClosed = false;
  const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 180000);
  if (timer.unref) timer.unref();
  response.on("close", () => { if (!response.writableEnded) { clientClosed = true; try { controller.abort(); } catch {} } });
  let upstream;
  try {
    let token = await aiGetFalconToken();
    upstream = await aiRequestFalcon(model.upstream, falconMessages, token, controller.signal);
    if (upstream.status === 401 || upstream.status === 403) {
      token = await aiGetFalconToken(true);
      upstream = await aiRequestFalcon(model.upstream, falconMessages, token, controller.signal);
    }
  } catch (error) {
    clearTimeout(timer);
    if (clientClosed) return;
    console.error("[ai] falcon request failed:", error && error.message);
    response.status(502).json({ error: "Could not reach Falcon Chat. Try again." });
    return;
  }
  if (!upstream.ok) {
    let text = "";
    try { text = await upstream.text(); } catch {}
    clearTimeout(timer);
    if (clientClosed) return;
    response.status(upstream.status === 429 ? 429 : 502).json({ error: aiFalconError(upstream.status, text) });
    return;
  }
  aiStartStream(response);
  let streamError = null;
  try {
    await aiRelayStream(upstream, (event) => {
      if (event.type === "delta") aiSendNdjson(response, { type: "delta", text: event.text });
      else if (event.type === "error") streamError = event.message;
    });
  } catch (error) {
    if (!clientClosed) {
      console.error("[ai] falcon stream error:", error && error.message);
      if (!streamError) streamError = "The connection to Falcon Chat stopped.";
    }
  }
  clearTimeout(timer);
  if (clientClosed) return;
  if (streamError) aiSendNdjson(response, { type: "error", message: String(streamError).slice(0, 240) });
  aiSendNdjson(response, { type: "done", model: model.name });
  if (!response.writableEnded) response.end();
}
async function aiHandleGoose(response, model, messages) {
  const controller = new AbortController();
  let clientClosed = false;
  const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 180000);
  if (timer.unref) timer.unref();
  response.on("close", () => { if (!response.writableEnded) { clientClosed = true; try { controller.abort(); } catch {} } });
  aiStartStream(response);
  const system = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n");
  const chatMessages = aiGooseMessages(messages.filter((message) => message.role !== "system"));
  if (system && chatMessages.length && chatMessages[0].role === "user") {
    if (typeof chatMessages[0].content === "string") chatMessages[0].content = `System instructions: ${system}\n\n${chatMessages[0].content}`;
    else if (Array.isArray(chatMessages[0].content) && chatMessages[0].content[0]?.type === "text") chatMessages[0].content[0].text = `System instructions: ${system}\n\n${chatMessages[0].content[0].text}`;
  }
  let streamError = null;
  try {
    await duckChat({
      model: model.upstream,
      messages: chatMessages,
      signal: controller.signal,
      maxRetries: 2,
      logger: { log() {}, warn: (message) => console.warn("[ai] goose:", message) },
      onDelta: (text) => { if (!clientClosed && text) aiSendNdjson(response, { type: "delta", text }); }
    });
  } catch (error) {
    if (!clientClosed) {
      console.error("[ai] goose error:", error && error.message);
      streamError = error && (error.status === 418 || error.status === 429)
        ? "This model is busy right now. Wait a minute and try again."
        : `The model could not finish: ${(error && error.message) || "request failed"}`;
    }
  }
  clearTimeout(timer);
  if (clientClosed) return;
  if (streamError) aiSendNdjson(response, { type: "error", message: String(streamError).slice(0, 240) });
  aiSendNdjson(response, { type: "done", model: model.name });
  if (!response.writableEnded) response.end();
}
app.get("/api/ai/models", (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.json({
    models: AI_MODELS.map(({ id, name, provider, providerName, logo, maker, makerLogo, description, vision }) => ({ id, name, provider, providerName, logo, maker, makerLogo, description, vision: Boolean(vision) })),
    default: AI_DEFAULT_MODEL
  });
});
app.post("/api/ai/chat", async (request, response) => {
  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    response.status(error.status || 400).json({ error: "Bad request." });
    return;
  }
  if (!body || typeof body !== "object") return response.status(400).json({ error: "Bad request." });
  const messages = aiNormalizeMessages(body.messages);
  if (!messages) return response.status(400).json({ error: "Send a message first." });
  const requested = typeof body.model === "string" && body.model.trim() ? body.model.trim() : AI_DEFAULT_MODEL;
  const model = AI_MODELS.find((item) => item.id === requested);
  if (!model) return response.status(400).json({ error: "Unknown model." });
  if (messages.some((message) => message.images && message.images.length) && !model.vision) {
    return response.status(400).json({ error: "This model cannot read images. Pick a Vision model." });
  }
  const system = typeof body.system === "string" ? body.system.replace(/\u0000/g, "").trim().slice(0, 12000) : "";
  const allMessages = system ? [{ role: "system", content: system }, ...messages] : messages;
  if (model.provider === "falcon") await aiHandleFalcon(response, model, allMessages);
  else if (model.provider === "goose") await aiHandleGoose(response, model, allMessages);
  else await aiHandleObscurify(response, model, allMessages);
});
const kyroProxy = kyroCatalog ? createKyroProxy(kyroCatalog.internal) : null;
if (kyroCatalog) {
  app.get("/kyro", (_request, response) => response.redirect(302, "/kyro/launcher.html"));
  app.get("/kyro/", (_request, response) => response.redirect(302, "/kyro/launcher.html"));
  app.use((request, response, next) => {
    if (!kyroProxy.routes.has(`${request.method} ${request.path}`)) return next();
    kyroProxy.request(request, response);
  });
  app.get("/api/kyro/games", async (_request, response) => {
    try {
      response.set("Cache-Control", "no-store").json({ games: await kyroCatalog.games() });
    } catch {
      response.status(502).json({ error: "The private Kyro catalog is unavailable." });
    }
  });
  app.get("/api/kyro/cover/:id", async (request, response) => {
    try {
      const cover = await kyroCatalog.cover(request.params.id);
      if (!cover) return response.sendStatus(404);
      response.type(cover.type).set("Cache-Control", "private, max-age=300").send(cover.bytes);
    } catch { response.sendStatus(502); }
  });
}
const catalogSources = {
  ublock: { repo: "uBlockOrigin/uBOL-home", asset: /^uBOLite_.+\.chromium\.zip$/i }
};
// Chrome Web Store search, icons and CRX downloads. Sapphire unpacks the CRX
// and keeps the store extension id from its header.
const webstoreSearchCache = new Map();
function webstoreIconPath(value) {
  return typeof value === "string" && /^https:\/\/lh[0-9]\.googleusercontent\.com\//i.test(value)
    ? `/api/webstore/icon?url=${encodeURIComponent(value)}` : null;
}
function webstoreHtmlData(html) {
  const arrays = [];
  const marker = /AF_initDataCallback\(\{key: '[^']+', hash: '[^']*', data:/g;
  let match;
  while ((match = marker.exec(html))) {
    const start = marker.lastIndex;
    let index = start, depth = 0, inString = false, escaped = false;
    for (; index < html.length; index += 1) {
      const char = html[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "[" || char === "{") depth += 1;
      else if (char === "]" || char === "}") {
        depth -= 1;
        if (depth === 0) { index += 1; break; }
      }
    }
    try { arrays.push(JSON.parse(html.slice(start, index))); } catch {}
    marker.lastIndex = Math.max(index, start);
  }
  return arrays;
}
function parseWebstoreSearch(html) {
  const results = [];
  const seen = new Set();
  const pending = webstoreHtmlData(html);
  while (pending.length && results.length < 24) {
    const value = pending.shift();
    if (!Array.isArray(value)) continue;
    const itemIcon = webstoreIconPath(value[5]) || webstoreIconPath(value[1]);
    if (value.length > 6 && typeof value[0] === "string" && /^[a-p]{32}$/.test(value[0]) && typeof value[2] === "string" && itemIcon) {
      if (!seen.has(value[0]) && value[2].trim()) {
        seen.add(value[0]);
        results.push({
          id: value[0],
          name: value[2].trim(),
          rating: typeof value[3] === "number" && Number.isFinite(value[3]) ? Math.round(value[3] * 10) / 10 : null,
          ratings: Number.isFinite(value[4]) ? value[4] : 0,
          users: Number.isFinite(value[14]) ? value[14] : 0,
          description: typeof value[6] === "string" ? value[6] : "",
          icon: itemIcon
        });
      }
      continue;
    }
    for (const child of value) if (Array.isArray(child)) pending.push(child);
  }
  return results;
}
// A chosen starter list for the "For You" shelf. The store search is not
// ranked well for a generic query, so look each pick up by its exact name.
const WEBSTORE_FOR_YOU = [
  "uBlock Origin Lite", "Tampermonkey", "Dark Reader", "SponsorBlock", "Bitwarden Password Manager",
  "Google Translate", "Grammarly", "Privacy Badger", "Wappalyzer", "Vimium", "StayFocusd", "Extensity"
];
app.get("/api/webstore/foryou", async (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  const cached = webstoreSearchCache.get("__foryou__");
  if (cached && cached.until > now) return response.json({ results: cached.results });
  try {
    const results = (await Promise.all(WEBSTORE_FOR_YOU.map(async (name) => {
      const key = `name:${name}`;
      const hit = webstoreSearchCache.get(key);
      if (hit && hit.until > now) return hit.results[0] || null;
      const upstream = await fetch(`https://chromewebstore.google.com/search/${encodeURIComponent(name)}?hl=en&gl=US`, {
        headers: { "User-Agent": AI_USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
        signal: AbortSignal.timeout(15000)
      }).catch(() => null);
      if (!upstream?.ok) return null;
      const found = parseWebstoreSearch(await upstream.text());
      webstoreSearchCache.set(key, { until: now + 10 * 60 * 1000, results: found.slice(0, 1) });
      return found[0] || null;
    }))).filter(Boolean);
    const seen = new Set();
    const unique = results.filter((item) => !seen.has(item.id) && seen.add(item.id));
    if (unique.length) webstoreSearchCache.set("__foryou__", { until: now + 5 * 60 * 1000, results: unique });
    if (webstoreSearchCache.size > 120) webstoreSearchCache.delete(webstoreSearchCache.keys().next().value);
    response.json({ results: unique });
  } catch (error) {
    console.error("Polestar Web Store For You failed:", error && error.message);
    response.json({ results: [] });
  }
});
app.get("/api/webstore/search", async (request, response) => {
  const query = String(request.query.q || "").trim().slice(0, 120);
  response.setHeader("Cache-Control", "no-store");
  if (!query) return response.json({ results: [] });
  const now = Date.now();
  const cached = webstoreSearchCache.get(query);
  if (cached && cached.until > now) return response.json({ results: cached.results });
  try {
    const upstream = await fetch(`https://chromewebstore.google.com/search/${encodeURIComponent(query)}?hl=en&gl=US`, {
      headers: { "User-Agent": AI_USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
      signal: AbortSignal.timeout(20000)
    });
    if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
    const results = parseWebstoreSearch(await upstream.text());
    webstoreSearchCache.set(query, { until: now + 5 * 60 * 1000, results });
    if (webstoreSearchCache.size > 60) webstoreSearchCache.delete(webstoreSearchCache.keys().next().value);
    response.json({ results });
  } catch (error) {
    console.error("Polestar Web Store search failed:", error && error.message);
    response.status(502).json({ error: "The Chrome Web Store search is unavailable. Try again." });
  }
});
app.get("/api/webstore/icon", async (request, response) => {
  let target;
  try { target = new URL(String(request.query.url || "")); } catch { return response.sendStatus(400); }
  if (target.protocol !== "https:" || !/^lh[0-9]\.googleusercontent\.com$/i.test(target.hostname)) return response.sendStatus(400);
  try {
    const upstream = await fetch(target, { headers: { "User-Agent": AI_USER_AGENT, Accept: "image/*" }, signal: AbortSignal.timeout(15000) });
    if (!upstream.ok) return response.sendStatus(upstream.status === 404 ? 404 : 502);
    const type = upstream.headers.get("content-type") || "";
    if (!/^image\//i.test(type)) return response.sendStatus(415);
    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (bytes.length > 2_000_000) return response.sendStatus(413);
    response.setHeader("Cache-Control", "public, max-age=86400");
    response.type(type).send(bytes);
  } catch { response.sendStatus(502); }
});
app.get("/api/webstore/install", async (request, response) => {
  const id = String(request.query.id || "").trim();
  if (!/^[a-p]{32}$/.test(id)) return response.status(400).json({ error: "Invalid extension id." });
  try {
    const target = `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=131.0&acceptformat=crx2,crx3&x=${encodeURIComponent(`id=${id}&uc`)}`;
    const upstream = await fetch(target, { headers: { "User-Agent": AI_USER_AGENT }, redirect: "follow", signal: AbortSignal.timeout(45000) });
    if (!upstream.ok) throw new Error(`Chrome Web Store answered HTTP ${upstream.status}`);
    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (!bytes.length || bytes.length > 80_000_000) throw new Error("Extension package is empty or too large.");
    const magic = bytes.subarray(0, 4).toString("latin1");
    if (magic !== "Cr24" && magic !== "PK\x03\x04") throw new Error("Chrome Web Store did not return an extension package.");
    response.type("application/x-chrome-extension").set("Cache-Control", "no-store").set("Content-Disposition", `attachment; filename="${id}.crx"`).send(bytes);
  } catch (error) {
    console.error("Polestar Web Store download failed:", error && error.message);
    response.status(502).json({ error: error.message || "Chrome Web Store download failed. Try again." });
  }
});
app.get("/api/catalog/:id", async (request, response) => {
  const source = Object.hasOwn(catalogSources, request.params.id) ? catalogSources[request.params.id] : null;
  if (!source) return response.sendStatus(404);
  try {
    const release = await fetch(`https://api.github.com/repos/${source.repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Polestar" }, signal: AbortSignal.timeout(15000) });
    if (!release.ok) throw new Error("Release unavailable");
    const asset = (await release.json()).assets.find((item) => source.asset.test(item.name));
    const assetUrl = asset && new URL(asset.browser_download_url);
    if (!asset || asset.size > 80_000_000 || assetUrl.hostname !== "github.com" || !assetUrl.pathname.toLowerCase().startsWith(`/${source.repo.toLowerCase()}/releases/download/`)) throw new Error("Release asset unavailable");
    const download = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(30000) });
    if (!download.ok) throw new Error("Download failed");
    const bytes = Buffer.from(await download.arrayBuffer());
    if (bytes.length > 80_000_000) throw new Error("Release too large");
    response.type("application/zip").set("Cache-Control", "no-store").send(bytes);
  } catch (error) { console.error("Polestar extension download failed:", error); response.status(502).json({ error: error.message || "Official release download unavailable." }); }
});
app.get(["/invisiproxy", "/invisiproxy/", "/invisiproxy/s"], (_request, response) => {
  response.setHeader("Service-Worker-Allowed", "/invisiproxy/");
  response.sendFile(path.join(__dirname, "public", "invisiproxy", "s.html"));
});
const handleBlox = createBloxHandler({
  hostDir: path.join(__dirname, "webblox"),
  engineDir: path.join(__dirname, "vendor", "webblox", "engine"),
  epoxyFile: path.join(dirOf("@mercuryworkshop/epoxy-transport"), "index.mjs")
});
app.use((request, response, next) => {
  if (request.path === "/blox" || request.path.startsWith("/blox/")) { handleBlox(request, response); return; }
  if ((request.method === "GET" || request.method === "HEAD") && isGmshelfGamePath(request.path)) {
    proxyGmshelfGame(request, response).catch((error) => {
      console.error("Polestar gmshelf fetch failed:", error && error.message);
      if (!response.headersSent) response.status(502).end();
    });
    return;
  }
  next();
});
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"], maxAge: 0 }));

app.get("/api/favicon", async (request, response) => {
  const domain = String(request.query.domain || "");
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain) || domain.length > 253) return response.sendStatus(400);
  try {
    const upstream = await fetch(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`, { signal: AbortSignal.timeout(6000) });
    if (!upstream.ok) return response.sendStatus(404);
    response.setHeader("Cache-Control", "public, max-age=86400");
    response.type(upstream.headers.get("content-type") || "image/png");
    response.send(Buffer.from(await upstream.arrayBuffer()));
  } catch { response.sendStatus(502); }
});

app.get("/health", (_request, response) => {
  const rustWispReady = Boolean(rustWisp?.ready);
  response.json({
    name: "Polestar",
    wisp: "/wisp/",
    wispBackend: rustWispReady ? "finalwisp" : "wisp-js",
    rustWispAvailable: hasRustWispBinary(),
    rustWispRunning: rustWispReady,
    vpnProfiles: vpnManager.list(),
    status: "ready"
  });
});

const bare = process.env.BARE_TOKEN ? createBareServer("/bare/") : null;
function bareAuthorized(request) {
  return Boolean(process.env.BARE_TOKEN && request.headers.authorization === `Bearer ${process.env.BARE_TOKEN}`);
}
// WebBlox game traffic is tunneled through /wt-ws/ to the WebTransport relay.
const wtWs = createWtWs();
const server = http.createServer({ highWaterMark: 1024 * 1024 }, (request, response) => {
  const requestPath = new URL(request.url || "/", "http://localhost").pathname;
  if (requestPath === "/dynamo" || requestPath.startsWith("/dynamo/")) {
    // Dynamo runs inside Polestar frames, so its documents need the same
    // isolation policy as the main app.
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    if (dynamoProxy.handle(request, response)) return;
  }
  if (requestPath.startsWith("/bare/")) {
    if (!bare || !bareAuthorized(request)) { response.writeHead(403).end(); return; }
    bare.routeRequest(request, response).catch(() => { if (!response.headersSent) response.writeHead(502); response.end(); });
    return;
  }
  app(request, response);
});
wisp.options.allow_private_ips = false;
wisp.options.allow_loopback_ips = false;
wisp.options.dns_result_order = "ipv4first";
// Wisp v2 UDP extension: enabled so UDP streams can pass through Wisp when a
// client asks for them. WebBlox game traffic uses /wt-ws/ instead (below).
wisp.options.wisp_version = 2;
wisp.options.allow_udp_streams = true;
// Larger Wisp flow-control window for uploads on the wisp-js fallback.
wisp.options.send_buffer_size = 512;
// /wisp/ uses wisp-js as the fallback. /wisp-rust/ uses finalwisp, which the
// browser picks by default when it is installed.
const sockets = new Set();
server.on("connection", (socket) => {
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 30000);
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});
server.on("upgrade", async (request, socket, head) => {
  const requestPath = new URL(request.url ?? "/", "http://localhost").pathname;
  if (requestPath.startsWith("/bare/")) {
    if (!bare || !bareAuthorized(request)) { socket.end(); return; }
    bare.routeUpgrade(request, socket, head).catch(() => socket.destroy());
    return;
  }
  if (kyroProxy && (/^\/otta\/v1\/signal\/[0-9a-f-]{36}$/i.test(requestPath) || /^\/api\/cloud\/signal\/[0-9a-f-]{36}$/i.test(requestPath))) {
    kyroProxy.upgrade(request, socket, head);
    return;
  }
  if (requestPath === "/dynamo" || requestPath.startsWith("/dynamo/")) {
    if (dynamoProxy.upgrade(request, socket, head)) return;
  }
  if (requestPath === "/wisp-rust/" || requestPath === "/wisp-rust") {
    request.url = "/wisp/";
    const instance = await ensureRustWisp();
    if (socket.destroyed) return;
    if (instance?.ready) instance.proxyUpgrade(request, socket, head);
    else wisp.routeRequest(request, socket, head);
    return;
  }
  const vpnMatch = /^\/wisp-vpn\/([a-z0-9][a-z0-9_-]{0,39})\/?$/.exec(requestPath);
  if (vpnMatch) {
    // VPN Wisp streams never fall back to wisp-js or a direct connection: a
    // dead VPN must fail closed so the VPS IP is not exposed.
    request.url = "/wisp/";
    await vpnManager.proxyUpgrade(vpnMatch[1], request, socket, head);
    return;
  }
  if (requestPath === "/wisp/" || requestPath === "/invisiproxy/wisp" || requestPath.startsWith("/invisiproxy/wisp/")) {
    request.url = "/wisp/";
    wisp.routeRequest(request, socket, head);
    return;
  }
  if (requestPath === "/wt-ws/" || requestPath.startsWith("/wt-ws/")) {
    wtWs(request, socket, head);
    return;
  }
  socket.end();
});

server.listen(port, host, () => {
  console.log(`✦ Polestar is ready at http://localhost:${port}`);
  console.log(`  Polestar listening on ${host}:${port}; Wisp at /wisp/ (wisp-js) and /wisp-rust/ (finalwisp, default when installed)`);
  if (vpnProfiles.length) console.log(`  VPN exits: ${vpnProfiles.map((profile) => `${profile.id} (${profile.name}, ${profile.location})`).join(", ")}`);
  // Rust Wisp is the default now, so start finalwisp now instead of on the first page load.
  if (hasRustWispBinary()) void ensureRustWisp();
});

function shutdown() {
  console.log("Polestar is shutting down");
  rustWisp?.stop();
  vpnManager.stopAll();
  server.close(() => process.exit(0));
  for (const socket of sockets) socket.destroy();
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
