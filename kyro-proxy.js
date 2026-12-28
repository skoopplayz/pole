import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

export const kyroProxyRoutes = new Set([
  "GET /otta/v1/health", "GET /otta/v1/games",
  "POST /otta/v1/createSession", "POST /otta/v1/startGame", "POST /otta/v1/setQuality",
  "POST /otta/v1/pingSession", "POST /otta/v1/quitSession",
  "GET /kyro/launcher.html", "GET /kyro/launcher.css", "GET /kyro/launcher.js",
  "GET /cloud.html", "GET /api/cloud/health", "GET /api/cloud/games", "GET /api/cloud/pool",
  "GET /api/cloud/account/queue",
  "POST /api/cloud/account", "POST /api/cloud/login", "POST /api/cloud/session", "POST /api/cloud/game", "POST /api/cloud/ping", "POST /api/cloud/quit",
  "POST /api/cloud/release", "POST /api/cloud/pool/start", "POST /api/cloud/pool/want"
]);

export function createKyroProxy(base) {
  const secure = base.protocol === "https:";
  const port = Number(base.port || (secure ? 443 : 80));
  const transport = secure ? https : http;

  function request(req, res) {
    const headers = { ...req.headers };
    delete headers.connection;
    delete headers["keep-alive"];
    delete headers["accept-encoding"];
    const hostHeader = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const forwardedProto = String(req.headers["x-forwarded-proto"] || (req.socket.encrypted ? "https" : "http")).split(",")[0].trim().toLowerCase();
    if (hostHeader) {
      headers.host = hostHeader;
      headers["x-forwarded-host"] = hostHeader;
    }
    headers["x-forwarded-proto"] = forwardedProto === "https" ? "https" : "http";
    const upstream = transport.request({
      protocol: base.protocol, hostname: base.hostname, port, method: req.method, path: req.url, headers
    }, (upstreamResponse) => {
      res.writeHead(upstreamResponse.statusCode || 502, upstreamResponse.headers);
      // The account queue sends its ticket before the body, so pass the headers on at once.
      if (upstreamResponse.headers["x-queue-ticket"]) res.flushHeaders();
      upstreamResponse.pipe(res);
    });
    upstream.on("error", () => {
      if (!res.headersSent) res.status(502).json({ error: "The private Kyro service is unavailable." });
      else res.destroy();
    });
    res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });
    req.pipe(upstream);
  }

  function upgrade(req, socket, head) {
    const options = { host: base.hostname, port };
    const upstream = secure
      ? tls.connect({ ...options, servername: net.isIP(base.hostname) ? undefined : base.hostname })
      : net.connect(options);
    const close = () => { upstream.destroy(); socket.destroy(); };
    upstream.on(secure ? "secureConnect" : "connect", () => {
      const headers = { ...req.headers, host: base.host };
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      for (const [name, value] of Object.entries(headers)) {
        if (value === undefined) continue;
        for (const item of Array.isArray(value) ? value : [value]) raw += `${name}: ${item}\r\n`;
      }
      raw += "\r\n";
      upstream.write(raw);
      if (head?.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", close);
    socket.on("error", close);
    socket.on("close", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
  }

  return { routes: kyroProxyRoutes, request, upgrade };
}
