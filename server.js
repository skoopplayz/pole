import express from "express";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { uvPath } from "@titaniumnetwork-dev/ultraviolet";
import { server as wisp } from "@mercuryworkshop/wisp-js/server";
import { createBareServer } from "@tomphttp/bare-server-node";
import { createKyroCatalog, createOttaplayCatalog } from "./kyro-catalog.js";
import { createKyroProxy } from "./kyro-proxy.js";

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

app.disable("x-powered-by");
app.use((request, response, next) => {
  // The Kyro launcher runs in its own browser tab and uses WebRTC, so it must
  // not carry the proxy isolation headers (they would block remote game images).
  const requestPath = request.path;
  if (requestPath.startsWith("/kyro")) {
    // The Kyro launcher runs in a frame inside the isolated Polestar page. Credentialless
    // COEP lets the frame load under that policy and still show remote game images.
    response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  } else if (!requestPath.startsWith("/otta/") && !requestPath.startsWith("/api/kyro/")) {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  }
  response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  next();
});

app.use("/scram/", express.static(scramjetPath));
app.use("/uv/", express.static(uvPath));
app.use("/baremux/", express.static(dirOf("@mercuryworkshop/bare-mux")));
app.use("/utils/", express.static(dirOf("@mercuryworkshop/scramjet-utils")));
app.use("/controller/", express.static(dirOf("@mercuryworkshop/scramjet-controller")));
app.use("/libcurl/", express.static(dirOf("@mercuryworkshop/libcurl-transport")));
app.use("/epoxy/", express.static(dirOf("@mercuryworkshop/epoxy-transport")));
app.use("/lucide/", express.static(path.join(dirOf("lucide"), "..", "umd")));
app.use("/tabler/", express.static(path.join(__dirname, "node_modules/@tabler/icons/icons/outline")));
app.use("/fonts/geist/", express.static(path.join(__dirname, "node_modules/geist/dist/fonts/geist-sans")));
app.get("/api/config", (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  // KYRO_INTERNAL_URL wins so the launcher always runs through the Polestar proxy when set.
  const kyroPrivate = Boolean(kyroCatalog);
  response.json({
    wispUrl: defaultWispUrl,
    kyroCloudUrl: kyroPrivate ? null : (kyroCloudUrl?.origin || null),
    kyroEnabled: Boolean(kyroCatalog || kyroCloudUrl),
    kyroPrivate,
    kyroLauncherUrl: kyroPrivate ? "/kyro/launcher.html" : null
  });
});
app.get("/api/ottaplay/games", async (_request, response) => {
  try {
    response.set("Cache-Control", "public, max-age=60").json({ games: await ottaplayCatalog() });
  } catch {
    response.status(502).json({ error: "Ottaplay catalog is unavailable. Try again later." });
  }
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
  adguard: { repo: "AdguardTeam/AdguardBrowserExtension", asset: /^chrome-mv3\.zip$/ }
};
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
  response.json({ name: "Polestar", wisp: "/wisp/", status: "ready" });
});

const bare = process.env.BARE_TOKEN ? createBareServer("/bare/") : null;
function bareAuthorized(request) {
  return Boolean(process.env.BARE_TOKEN && request.headers.authorization === `Bearer ${process.env.BARE_TOKEN}`);
}
const server = http.createServer((request, response) => {
  if (new URL(request.url || "/", "http://localhost").pathname.startsWith("/bare/")) {
    if (!bare || !bareAuthorized(request)) { response.writeHead(403).end(); return; }
    bare.routeRequest(request, response).catch(() => { if (!response.headersSent) response.writeHead(502); response.end(); });
    return;
  }
  app(request, response);
});
wisp.options.allow_private_ips = false;
wisp.options.allow_loopback_ips = false;
wisp.options.dns_result_order = "ipv4first";
const sockets = new Set();
server.on("connection", (socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});
server.on("upgrade", (request, socket, head) => {
  const requestPath = new URL(request.url ?? "/", "http://localhost").pathname;
  if (requestPath.startsWith("/bare/")) {
    if (!bare || !bareAuthorized(request)) { socket.end(); return; }
    bare.routeUpgrade(request, socket, head).catch(() => socket.destroy());
    return;
  }
  if (kyroProxy && /^\/otta\/v1\/signal\/[0-9a-f-]{36}$/i.test(requestPath)) {
    kyroProxy.upgrade(request, socket, head);
    return;
  }
  if (requestPath === "/wisp/") {
    request.url = requestPath;
    wisp.routeRequest(request, socket, head);
    return;
  }
  socket.end();
});

server.listen(port, host, () => {
  console.log(`✦ Polestar is ready at http://localhost:${port}`);
  console.log(`  Polestar listening on ${host}:${port}; Wisp mounted at /wisp/`);
});

function shutdown() {
  console.log("Polestar is shutting down");
  server.close(() => process.exit(0));
  for (const socket of sockets) socket.destroy();
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
