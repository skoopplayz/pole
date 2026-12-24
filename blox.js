// Serves /blox/: the webblox browser client host page, its relay worker, the
// epoxy Wisp client and the engine files from vendor/webblox/engine/.
// Every response is cross-origin isolated so the engine can use shared memory.
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

const HOST_FILES = new Set(["index.html", "host.js", "host.css", "sw.js", "shims.js"]);
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
  ".lua": "text/plain; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav"
};

function isolated(response, headers = {}) {
  response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Content-Type-Options", "nosniff");
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
}

function notFound(response) {
  if (response.headersSent) { response.end(); return; }
  isolated(response, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  response.status(404).end("Not found");
}

export function createBloxHandler({ hostDir, engineDir, epoxyFile }) {
  const hostRoot = path.resolve(hostDir);
  const engineRoot = path.resolve(engineDir);
  const epoxy = path.resolve(epoxyFile);
  const wtShim = path.resolve(hostRoot, "wt-shim.js");

  async function serveFile(request, response, filePath, extraHeaders = {}) {
    let stat;
    try { stat = await fs.promises.stat(filePath); } catch { return false; }
    if (!stat.isFile()) return false;
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "Last-Modified": stat.mtime.toUTCString(),
      ...extraHeaders
    };
    if (!extraHeaders["Content-Type"] && !MIME_TYPES[ext]) headers["Content-Type"] = "application/octet-stream";
    isolated(response, headers);
    const since = Date.parse(request.headers["if-modified-since"] || "");
    if (Number.isFinite(since) && Math.floor(stat.mtimeMs / 1000) <= Math.floor(since / 1000)) {
      response.status(304).end();
      return true;
    }
    if (request.method === "HEAD") {
      response.setHeader("Content-Length", stat.size);
      response.end();
      return true;
    }
    response.setHeader("Content-Length", stat.size);
    await new Promise((resolve) => {
      const stream = fs.createReadStream(filePath);
      stream.on("error", () => { response.destroy(); resolve(); });
      response.on("finish", resolve);
      response.on("close", resolve);
      stream.pipe(response);
    });
    return true;
  }

  async function fromCdn(request, response, relative) {
    let source;
    try {
      source = JSON.parse(await fs.promises.readFile(path.join(engineRoot, "version.json"), "utf8")).source;
    } catch {
      return false;
    }
    if (typeof source !== "string" || !source.startsWith("https://setup.rbxcdn.com/webclient/")) return false;
    try {
      const upstream = await fetch(`${source}/${encodeURI(relative)}`, {
        method: request.method,
        headers: { "User-Agent": "Polestar" },
        signal: AbortSignal.timeout(30000)
      });
      if (!upstream.ok) return false;
      const ext = path.extname(relative).toLowerCase();
      isolated(response, {
        "Content-Type": MIME_TYPES[ext] || upstream.headers.get("content-type") || "application/octet-stream",
        "Cache-Control": "no-cache"
      });
      if (request.method === "HEAD" || !upstream.body) {
        response.end();
        return true;
      }
      // Stream the body: WebClient.wasm is about 100 MB and must not sit in RAM.
      const body = Readable.fromWeb(upstream.body);
      await new Promise((resolve) => {
        body.on("error", () => { response.destroy(); resolve(); });
        response.on("finish", resolve);
        response.on("close", () => { body.destroy(); resolve(); });
        body.pipe(response);
      });
      return true;
    } catch {
      if (response.headersSent) { response.end(); return true; }
      return false;
    }
  }

  // WebClient.js runs on the main thread and in every pthread worker, so the
  // WebTransport tunnel shim must be part of that script. Prepending it here
  // puts all game traffic on /wt-ws/ instead of a direct QUIC connection.
  async function serveWebClient(request, response, filePath, relative) {
    const shim = await fs.promises.readFile(wtShim).catch(() => Buffer.alloc(0));
    let body = await fs.promises.readFile(filePath).catch(() => null);
    if (!body) {
      let source;
      try {
        source = JSON.parse(await fs.promises.readFile(path.join(engineRoot, "version.json"), "utf8")).source;
      } catch {}
      if (typeof source !== "string" || !source.startsWith("https://setup.rbxcdn.com/webclient/")) return false;
      try {
        const upstream = await fetch(`${source}/${encodeURI(relative)}`, {
          method: request.method,
          headers: { "User-Agent": "Polestar" },
          signal: AbortSignal.timeout(30000)
        });
        if (!upstream.ok) return false;
        body = Buffer.from(await upstream.arrayBuffer());
      } catch {
        return false;
      }
    }
    const data = Buffer.concat([shim, body]);
    isolated(response, {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "Content-Length": data.length
    });
    response.end(request.method === "HEAD" ? undefined : data);
    return true;
  }

  return function handleBlox(request, response) {
    (async () => {
      if (request.method !== "GET" && request.method !== "HEAD") {
        isolated(response, { "Content-Type": "text/plain; charset=utf-8" });
        response.status(405).setHeader("Allow", "GET, HEAD").end("Method not allowed");
        return;
      }
      if (request.path === "/blox") {
        response.redirect(302, "/blox/");
        return;
      }
      if (!request.path.startsWith("/blox/")) return notFound(response);
      let relative;
      try {
        relative = decodeURIComponent(request.path.slice("/blox/".length));
      } catch {
        return notFound(response);
      }
      if (relative === "") relative = "index.html";
      if (relative.includes("\0") || relative.includes("\\")) return notFound(response);
      if (relative === "epoxy.mjs") {
        if (!(await serveFile(request, response, epoxy))) notFound(response);
        return;
      }
      if (HOST_FILES.has(relative)) {
        if (!(await serveFile(request, response, path.resolve(hostRoot, relative)))) notFound(response);
        return;
      }
      if (!relative.startsWith("engine/")) return notFound(response);
      const rest = relative.slice("engine/".length);
      if (!rest || rest.split("/").some((part) => part === "" || part === "." || part === "..")) return notFound(response);
      const filePath = path.resolve(engineRoot, rest);
      if (!filePath.startsWith(`${engineRoot}${path.sep}`)) return notFound(response);
      if (rest === "WebClient.js") {
        if (await serveWebClient(request, response, filePath, rest)) return;
      } else if (/^WebClient\.wasm(?:\.(?:gz|br))?$/i.test(rest)) {
        // The engine asks for WebClient.wasm, .wasm.gz, or .wasm.br. Only the
        // gzip copy is stored locally, so it must answer with Content-Encoding:
        // gzip; sending the compressed bytes raw breaks the wasm compile.
        const encoded = /\.(?:gz|br)$/i.test(rest) || /\bgzip\b/i.test(request.headers["accept-encoding"] || "");
        if (encoded) {
          if (await serveFile(request, response, `${engineRoot}/WebClient.wasm.gz`, {
            "Content-Type": "application/wasm",
            "Content-Encoding": "gzip",
            "Vary": "Accept-Encoding"
          })) return;
        }
        if (await serveFile(request, response, `${engineRoot}/WebClient.wasm`)) return;
      } else if (await serveFile(request, response, filePath)) return;
      if (await fromCdn(request, response, rest)) return;
      notFound(response);
    })().catch((error) => {
      console.error("Polestar blox error:", error && error.message);
      if (!response.headersSent) {
        isolated(response, { "Content-Type": "text/plain; charset=utf-8" });
        response.status(500).end("Server error");
      } else response.end();
    });
  };
}
