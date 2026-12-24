// Rammerhead proxy engine: runs the rammerhead package on a private loopback
// port and forwards Polestar's /<sessionId>/<url> traffic to it, so the browser
// only ever talks to the Polestar origin.
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const SERVICE_ROUTES = new Set([
  "/hammerhead.js",
  "/rammerhead.js",
  "/task.js",
  "/iframe-task.js",
  "/messaging",
  "/worker-hammerhead.js",
  "/transport-worker.js",
  "/api/shuffleDict",
  "/syncLocalStorage"
]);

export function isRammerheadPath(pathname) {
  if (SERVICE_ROUTES.has(pathname)) return true;
  return /^\/[0-9a-f]{32}(?:\/|$)/i.test(pathname);
}

let servicePromise = null;

export function ensureRammerhead() {
  if (!servicePromise) {
    servicePromise = startService().catch((error) => {
      servicePromise = null;
      throw error;
    });
  }
  return servicePromise;
}

async function startService() {
  const { RammerheadProxy, RammerheadSession, RammerheadSessionMemoryStore, RammerheadLogging, generateId } = require("rammerhead");
  const logger = new RammerheadLogging({ logLevel: "error" });
  const store = new RammerheadSessionMemoryStore();
  const proxy = new RammerheadProxy({
    logger,
    bindingAddress: "127.0.0.1",
    port: 0,
    crossDomainPort: null,
    disableHttp2: true,
    getServerInfo(request) {
      const hostHeader = String(request.headers["x-forwarded-host"] || request.headers.host || "localhost");
      const proto = String(request.headers["x-forwarded-proto"] || "http").replace(/:$/, "");
      let hostname = hostHeader;
      let port = proto === "https" ? 443 : 80;
      try {
        const parsed = new URL(`${proto}://${hostHeader}`);
        hostname = parsed.hostname;
        port = Number(parsed.port || (proto === "https" ? 443 : 80));
      } catch {}
      return { hostname, port, protocol: `${proto}:` };
    }
  });
  store.attachToProxy(proxy);
  await new Promise((resolve) => {
    if (proxy.server1?.listening) return resolve();
    proxy.server1?.once("listening", resolve);
    setTimeout(resolve, 1500);
  });
  const port = proxy.server1?.address()?.port;
  if (!port) throw new Error("Rammerhead did not start.");
  console.log(`  Rammerhead engine ready on 127.0.0.1:${port}`);

  return {
    createSession() {
      const id = generateId();
      // Keep readable /<sessionId>/<url> paths: Polestar reads the page URL from
      // the frame path, and URL shuffling is only an anti-blocking extra.
      const session = new RammerheadSession({ id, disableShuffling: true });
      store.mapStore.set(id, session);
      return id;
    },
    proxyRequest(request, response) {
      const headers = {
        ...request.headers,
        "x-forwarded-host": request.headers.host || "",
        "x-forwarded-proto": request.headers["x-forwarded-proto"] || (request.socket.encrypted ? "https" : "http")
      };
      delete headers["accept-encoding"];
      const upstream = http.request({
        host: "127.0.0.1",
        port,
        method: request.method,
        path: request.url,
        headers
      }, (upstreamResponse) => {
        const headers = { ...upstreamResponse.headers };
        // This handler runs before Express middleware, so add the headers the
        // isolated Polestar page needs to frame the proxied page.
        headers["cross-origin-resource-policy"] = "cross-origin";
        // The Polestar page is cross-origin isolated, so nested pages must be
        // isolated too (or Chrome replaces the frame with an error page).
        headers["cross-origin-opener-policy"] = "same-origin";
        headers["cross-origin-embedder-policy"] = "require-corp";
        delete headers["x-frame-options"];
        if (headers["content-security-policy"]) {
          const cleaned = String(headers["content-security-policy"])
            .split(";")
            .filter((part) => !/^\s*frame-ancestors\b/i.test(part))
            .join(";");
          if (cleaned.trim()) headers["content-security-policy"] = cleaned;
          else delete headers["content-security-policy"];
        }
        response.writeHead(upstreamResponse.statusCode || 502, headers);
        upstreamResponse.pipe(response);
      });
      upstream.on("error", (error) => {
        console.error("Polestar Rammerhead request failed:", error && error.message);
        if (!response.headersSent) response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Rammerhead could not reach this page.");
      });
      request.pipe(upstream);
    },
    upgrade(request, socket, head) {
      const lines = [`${request.method} ${request.url} HTTP/1.1`];
      for (let i = 0; i < request.rawHeaders.length; i += 2) {
        const name = request.rawHeaders[i];
        if (/^(x-forwarded-host|x-forwarded-proto)$/i.test(name)) continue;
        lines.push(`${name}: ${request.rawHeaders[i + 1]}`);
      }
      lines.push(`X-Forwarded-Host: ${request.headers.host || ""}`);
      lines.push(`X-Forwarded-Proto: ${request.headers["x-forwarded-proto"] || (request.socket.encrypted ? "https" : "http")}`);
      const upstream = net.connect(port, "127.0.0.1", () => {
        upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
        if (head && head.length) upstream.write(head);
        socket.pipe(upstream);
        upstream.pipe(socket);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("error", () => upstream.destroy());
    }
  };
}
