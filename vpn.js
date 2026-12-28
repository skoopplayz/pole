// Optional per-location VPN exits for the hosted Wisp server.
// Each profile points at a wireproxy SOCKS5 listener (running WireGuard in
// userspace). Polestar starts one finalwisp process per profile with
// --upstream set to that SOCKS5 proxy, so browser traffic exits through the
// VPN instead of the VPS IP. There is no fallback to a direct connection.
import { readFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { hasRustWispBinary, startRustWisp } from "./rust-wisp.js";

const MAX_PROFILES = 24;
const IP_CACHE_MS = 60_000;

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function normalizeProxy(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (!["socks5:", "socks5h:"].includes(url.protocol)) return null;
    if (!url.hostname || !url.port) return null;
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    if (url.pathname && url.pathname !== "/") return null;
    if (url.search || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

// VPN_PROFILES can hold a JSON array directly, or VPN_PROFILES_FILE can point
// at a JSON file (for example /app/vpns.json mounted read-only in Docker).
export function loadVpnProfiles(env = process.env, logger = console) {
  let raw = typeof env.VPN_PROFILES === "string" ? env.VPN_PROFILES.trim() : "";
  const file = typeof env.VPN_PROFILES_FILE === "string" ? env.VPN_PROFILES_FILE.trim() : "";
  if (!raw && file) {
    try {
      raw = readFileSync(file, "utf8").trim();
    } catch (error) {
      logger.warn?.(`Polestar VPN: could not read VPN_PROFILES_FILE (${file}): ${error.message}`);
      return [];
    }
  }
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    logger.warn?.("Polestar VPN: VPN_PROFILES is not valid JSON; VPN is disabled.");
    return [];
  }
  if (!Array.isArray(parsed)) {
    logger.warn?.("Polestar VPN: VPN_PROFILES must be a JSON array; VPN is disabled.");
    return [];
  }
  const profiles = [];
  const usedIds = new Set();
  for (const item of parsed) {
    if (!item || typeof item !== "object" || profiles.length >= MAX_PROFILES) continue;
    const proxy = normalizeProxy(item.proxy ?? item.upstream);
    if (!proxy) {
      logger.warn?.("Polestar VPN: skipping a profile without a valid socks5:// or socks5h:// proxy.");
      continue;
    }
    const name = String(item.name || item.provider || "VPN").trim().slice(0, 60) || "VPN";
    const location = String(item.location || "").trim().slice(0, 80) || new URL(proxy).hostname;
    let baseId = slugify(item.id || `${name}-${location}`) || "vpn";
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) id = `${baseId.slice(0, 28)}-${suffix++}`;
    usedIds.add(id);
    profiles.push({ id, name, location, proxy });
  }
  return profiles;
}

function decodeChunked(text) {
  let output = "";
  let cursor = 0;
  while (cursor < text.length) {
    const lineEnd = text.indexOf("\r\n", cursor);
    if (lineEnd < 0) break;
    const size = parseInt(text.slice(cursor, lineEnd).trim(), 16);
    if (!Number.isFinite(size) || size <= 0) break;
    const start = lineEnd + 2;
    output += text.slice(start, start + size);
    cursor = start + size + 2;
  }
  return output;
}

// Open a TCP tunnel through a SOCKS5 proxy to targetHost:targetPort.
function socks5Tunnel(proxyUrl, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    let proxy;
    try {
      proxy = new URL(proxyUrl);
    } catch {
      reject(new Error("The VPN proxy address is invalid."));
      return;
    }
    const proxyHost = proxy.hostname.replace(/^\[|\]$/g, "");
    const proxyPort = Number(proxy.port || 1080);
    const username = proxy.username ? decodeURIComponent(proxy.username) : "";
    const password = proxy.password ? decodeURIComponent(proxy.password) : "";
    const socket = net.connect({ host: proxyHost, port: proxyPort });
    let settled = false;
    let stage = "greeting";
    let buffer = Buffer.alloc(0);

    const cleanup = () => {
      clearTimeout(timer);
      socket.off("connect", onConnect);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (buffer.length) socket.unshift(buffer);
      resolve(socket);
    };
    const onError = (error) => fail(new Error(`The VPN proxy could not be reached: ${error.message}`));
    const onClose = () => fail(new Error("The VPN proxy closed the connection during setup."));
    const timer = setTimeout(() => fail(new Error("The VPN proxy timed out.")), timeoutMs);

    const sendConnect = () => {
      const portBytes = Buffer.from([(targetPort >> 8) & 255, targetPort & 255]);
      let request;
      if (net.isIPv4(targetHost)) {
        request = Buffer.concat([Buffer.from([5, 1, 0, 1]), Buffer.from(targetHost.split(".").map(Number)), portBytes]);
      } else {
        const host = Buffer.from(targetHost);
        if (host.length > 255) { fail(new Error("The VPN check host name is too long.")); return; }
        request = Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), host, portBytes]);
      }
      stage = "reply";
      socket.write(request);
    };

    const onConnect = () => {
      const methods = username || password ? [0, 2] : [0];
      socket.write(Buffer.from([5, methods.length, ...methods]));
      stage = "method";
    };

    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === "method") {
        if (buffer.length < 2) return;
        if (buffer[0] !== 5) { fail(new Error("The VPN proxy sent an invalid SOCKS5 reply.")); return; }
        const method = buffer[1];
        buffer = buffer.subarray(2);
        if (method === 0) {
          sendConnect();
        } else if (method === 2) {
          const user = Buffer.from(username);
          const pass = Buffer.from(password);
          if (user.length > 255 || pass.length > 255) { fail(new Error("The VPN proxy credentials are too long.")); return; }
          stage = "auth";
          socket.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
        } else {
          fail(new Error("The VPN proxy refused the SOCKS5 login."));
        }
        if (stage === "reply") onData(Buffer.alloc(0));
        return;
      }
      if (stage === "auth") {
        if (buffer.length < 2) return;
        const status = buffer[1];
        buffer = buffer.subarray(2);
        if (status !== 0) { fail(new Error("The VPN proxy rejected its username or password.")); return; }
        sendConnect();
        if (buffer.length) onData(Buffer.alloc(0));
        return;
      }
      if (stage === "reply") {
        if (buffer.length < 4) return;
        if (buffer[0] !== 5) { fail(new Error("The VPN proxy sent an invalid SOCKS5 connect reply.")); return; }
        const reply = buffer[1];
        const atyp = buffer[3];
        let addressBytes;
        if (atyp === 1) addressBytes = 4;
        else if (atyp === 4) addressBytes = 16;
        else if (atyp === 3) {
          if (buffer.length < 5) return;
          addressBytes = buffer[4];
          const needed = 5 + addressBytes + 2;
          if (buffer.length < needed) return;
          buffer = buffer.subarray(needed);
        } else {
          fail(new Error("The VPN proxy used an unknown address type."));
          return;
        }
        if (atyp !== 3) {
          const needed = 4 + addressBytes + 2;
          if (buffer.length < needed) return;
          buffer = buffer.subarray(needed);
        }
        if (reply !== 0) {
          const reasons = { 1: "general failure", 2: "connection not allowed", 3: "network unreachable", 4: "host unreachable", 5: "connection refused", 6: "TTL expired", 7: "command not supported", 8: "address type not supported" };
          fail(new Error(`The VPN proxy could not reach the internet (${reasons[reply] || `SOCKS5 error ${reply}`}).`));
          return;
        }
        finish();
      }
    };

    socket.once("connect", onConnect);
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

function httpsGetText(socket, host, path, timeoutMs) {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername: host, rejectUnauthorized: true });
    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (error, text) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) { secure.destroy(); reject(error); }
      else resolve(text);
    };
    const timer = setTimeout(() => finish(new Error("The VPN exit check timed out.")), timeoutMs);
    secure.once("secureConnect", () => {
      secure.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: Polestar-VPN-Check\r\nAccept: */*\r\nConnection: close\r\n\r\n`);
    });
    secure.on("data", (chunk) => {
      total += chunk.length;
      if (total > 131072) { finish(new Error("The VPN exit check returned too much data.")); return; }
      chunks.push(chunk);
    });
    secure.once("end", () => finish(null, Buffer.concat(chunks).toString("utf8")));
    secure.once("error", (error) => finish(new Error(`The VPN exit check failed: ${error.message}`)));
    secure.once("close", () => { if (!settled) finish(new Error("The VPN exit check closed early.")); });
  });
}

// Ask api.ipify.org for the public IP seen through a SOCKS5 proxy.
export async function probeProxyExitIp(proxyUrl, { host = "api.ipify.org", path = "/", timeoutMs = 12000 } = {}) {
  const socket = await socks5Tunnel(proxyUrl, host, 443, Math.min(timeoutMs, 9000));
  const raw = await httpsGetText(socket, host, path, timeoutMs);
  const headerEnd = raw.indexOf("\r\n\r\n");
  if (headerEnd < 0) throw new Error("The VPN exit check returned an invalid reply.");
  const headers = raw.slice(0, headerEnd);
  if (!/^HTTP\/1\.[01] 200\b/.test(headers)) throw new Error("The VPN exit check was refused.");
  let body = raw.slice(headerEnd + 4);
  if (/\r\ntransfer-encoding:\s*chunked\b/i.test(headers)) body = decodeChunked(body);
  const ip = body.trim();
  if (net.isIP(ip)) return ip;
  const ipv4 = body.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
  if (ipv4) {
    const valid = ipv4[0].split(".").every((part) => Number(part) <= 255);
    if (valid) return ipv4[0];
  }
  throw new Error("The VPN exit check did not return an IP address.");
}

class BufferedSocketReader {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.waiter = null;
    this.failure = null;
    this.onData = (chunk) => {
      if (this.failure) return;
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.pump();
    };
    this.onError = (error) => this.abort(new Error(error?.message || "Socket error during SOCKS5 handshake."));
    this.onEnd = () => this.abort(new Error("Socket ended during SOCKS5 handshake."));
    this.onClose = () => this.abort(new Error("Socket closed during SOCKS5 handshake."));
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("end", this.onEnd);
    socket.on("close", this.onClose);
  }

  pump() {
    if (!this.waiter || this.buffer.length < this.waiter.n) return;
    const waiter = this.waiter;
    this.waiter = null;
    waiter.resolve(this.take(waiter.n));
  }

  take(n) {
    const value = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return value;
  }

  abort(error) {
    if (this.failure) return;
    this.failure = error;
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter.reject(error);
    }
  }

  read(n) {
    if (this.failure) return Promise.reject(this.failure);
    if (this.buffer.length >= n) return Promise.resolve(this.take(n));
    return new Promise((resolve, reject) => {
      this.waiter = { n, resolve, reject };
    });
  }

  // Remove handshake listeners and return any bytes already read past the reply.
  detach() {
    this.socket.off("data", this.onData);
    this.socket.off("error", this.onError);
    this.socket.off("end", this.onEnd);
    this.socket.off("close", this.onClose);
    const rest = this.buffer;
    this.buffer = Buffer.alloc(0);
    this.waiter = null;
    return rest;
  }
}

function socksReply(code) {
  return Buffer.from([5, code >= 1 && code <= 8 ? code : 1, 0, 1, 0, 0, 0, 0, 0, 0]);
}

// finalwisp sends fully qualified names with a trailing dot to socks5h exits
// (google.com.). wireproxy resolves names with gVisor's tunnel DNS, which does
// not accept the trailing dot. This small local SOCKS5 relay accepts finalwisp's
// request, removes trailing dots, and forwards the request to the real proxy
// (wireproxy) with its optional username/password. DNS still resolves inside
// the VPN, and the proxy never sees the VPS IP.
async function handleNormalizerClient(client, upstreamProxyUrl) {
  const proxy = new URL(upstreamProxyUrl);
  const upstreamHost = proxy.hostname.replace(/^\[|\]$/g, "");
  const upstreamPort = Number(proxy.port || 1080);
  const username = proxy.username ? decodeURIComponent(proxy.username) : "";
  const password = proxy.password ? decodeURIComponent(proxy.password) : "";
  const hasAuth = Boolean(username || password);
  let upstream = null;
  let clientReader = null;
  let upstreamReader = null;
  let linked = false;
  let requestReceived = false;
  const timer = setTimeout(() => {
    try { client.destroy(); } catch {}
    try { upstream?.destroy(); } catch {}
  }, 12_000);
  try {
    if (username.length > 255 || password.length > 255) throw new Error("VPN proxy credentials are too long.");
    client.setNoDelay(true);
    clientReader = new BufferedSocketReader(client);
    const greeting = await clientReader.read(2);
    if (greeting[0] !== 5) { client.destroy(); return; }
    const methods = await clientReader.read(greeting[1]);
    if (!methods.includes(0)) { client.end(Buffer.from([5, 0xff])); return; }
    client.write(Buffer.from([5, 0]));
    const head = await clientReader.read(4);
    if (head[0] !== 5 || head[2] !== 0) { client.end(socksReply(1)); return; }
    const command = head[1];
    const addressType = head[3];
    let targetType;
    let targetBytes;
    if (addressType === 1) {
      targetType = 1;
      targetBytes = await clientReader.read(4);
    } else if (addressType === 4) {
      targetType = 4;
      targetBytes = await clientReader.read(16);
    } else if (addressType === 3) {
      const length = await clientReader.read(1);
      const rawName = await clientReader.read(length[0]);
      const host = rawName.toString("utf8").replace(/\.+$/, "");
      if (!host || Buffer.byteLength(host) > 255) { requestReceived = true; client.end(socksReply(1)); return; }
      targetType = 3;
      targetBytes = Buffer.from(host);
    } else {
      requestReceived = true;
      client.end(socksReply(8));
      return;
    }
    const portBytes = await clientReader.read(2);
    requestReceived = true;
    if (command !== 1) { client.end(socksReply(7)); return; }

    upstream = net.connect({ host: upstreamHost, port: upstreamPort });
    upstream.setNoDelay(true);
    await new Promise((resolve, reject) => {
      const onConnect = () => { upstream.off("error", onError); resolve(); };
      const onError = (error) => { upstream.off("connect", onConnect); reject(error); };
      upstream.once("connect", onConnect);
      upstream.once("error", onError);
    });
    upstreamReader = new BufferedSocketReader(upstream);
    const offered = hasAuth ? [0, 2] : [0];
    upstream.write(Buffer.from([5, offered.length, ...offered]));
    const upstreamGreeting = await upstreamReader.read(2);
    if (upstreamGreeting[0] !== 5) throw new Error("The VPN proxy sent an invalid SOCKS5 reply.");
    if (upstreamGreeting[1] === 2) {
      if (!hasAuth) throw new Error("The VPN proxy requires a username and password.");
      const user = Buffer.from(username);
      const pass = Buffer.from(password);
      upstream.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
      const authReply = await upstreamReader.read(2);
      if (authReply[1] !== 0) throw new Error("The VPN proxy rejected its username or password.");
    } else if (upstreamGreeting[1] !== 0) {
      throw new Error("The VPN proxy refused the SOCKS5 login.");
    }
    const request = targetType === 3
      ? Buffer.concat([Buffer.from([5, 1, 0, 3, targetBytes.length]), targetBytes, portBytes])
      : Buffer.concat([Buffer.from([5, 1, 0, targetType]), targetBytes, portBytes]);
    upstream.write(request);
    const replyHead = await upstreamReader.read(4);
    if (replyHead[0] !== 5) throw new Error("The VPN proxy sent an invalid SOCKS5 connect reply.");
    const reply = replyHead[1];
    const replyType = replyHead[3];
    let consume;
    if (replyType === 1) consume = 6;
    else if (replyType === 4) consume = 18;
    else if (replyType === 3) {
      const length = await upstreamReader.read(1);
      consume = length[0] + 2;
    } else throw new Error("The VPN proxy used an unknown address type.");
    await upstreamReader.read(consume);
    if (reply !== 0) { client.end(socksReply(reply)); return; }

    const clientRest = clientReader.detach();
    const upstreamRest = upstreamReader.detach();
    clientReader = null;
    upstreamReader = null;
    linked = true;
    let closed = false;
    const closeBoth = () => {
      if (closed) return;
      closed = true;
      try { client.destroy(); } catch {}
      try { upstream.destroy(); } catch {}
    };
    client.on("error", closeBoth);
    upstream.on("error", closeBoth);
    client.on("close", closeBoth);
    upstream.on("close", closeBoth);
    client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
    if (clientRest.length) upstream.write(clientRest);
    if (upstreamRest.length) client.write(upstreamRest);
    if (client.readableEnded) upstream.end();
    else if (upstream.readableEnded) client.end();
    else {
      client.pipe(upstream);
      upstream.pipe(client);
    }
  } catch {
    if (!client.destroyed) {
      if (requestReceived) { try { client.end(socksReply(1)); } catch { client.destroy(); } }
      else client.destroy();
    }
  } finally {
    clearTimeout(timer);
    if (!linked) {
      try { clientReader?.detach(); } catch {}
      try { upstreamReader?.detach(); } catch {}
      try { upstream?.destroy(); } catch {}
    }
  }
}

// Start a loopback-only SOCKS5 relay that strips trailing dots from request
// hostnames before forwarding to the configured VPN proxy.
export function startSocks5Normalizer(upstreamProxyUrl) {
  return new Promise((resolve, reject) => {
    const sockets = new Set();
    const server = net.createServer((client) => {
      sockets.add(client);
      client.once("close", () => sockets.delete(client));
      void handleNormalizerClient(client, upstreamProxyUrl);
    });
    const onListenError = (error) => reject(error);
    server.once("error", onListenError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onListenError);
      const { port } = server.address();
      resolve({
        url: `socks5h://127.0.0.1:${port}`,
        port,
        close() {
          for (const socket of sockets) { try { socket.destroy(); } catch {} }
          return new Promise((done) => { try { server.close(() => done()); } catch { done(); } });
        }
      });
    });
  });
}

export function createVpnManager({
  profiles = [],
  startWisp = (options) => startRustWisp(options),
  probeExit = (proxy) => probeProxyExitIp(proxy),
  startNormalizer = (proxy) => startSocks5Normalizer(proxy),
  logger = console
} = {}) {
  const entries = new Map(profiles.map((profile) => [profile.id, {
    profile,
    instance: null,
    normalizer: null,
    promise: null,
    ip: "",
    ipCheckedAt: 0,
    error: ""
  }]));

  function list() {
    return profiles.map((profile) => {
      const entry = entries.get(profile.id);
      return {
        id: profile.id,
        name: profile.name,
        location: profile.location,
        connected: Boolean(entry.instance?.ready && entry.ip),
        ip: entry.ip || ""
      };
    });
  }

  async function ensureInstance(entry) {
    if (entry.instance?.ready) return entry.instance;
    if (entry.instance && !entry.instance.ready) entry.instance = null;
    if (!entry.promise) {
      entry.error = "";
      entry.promise = Promise.resolve()
        .then(async () => {
          if (!entry.normalizer) entry.normalizer = await startNormalizer(entry.profile.proxy);
          return startWisp({
            upstream: entry.normalizer.url,
            label: `vpn:${entry.profile.id}`,
            workers: 1,
            memBudget: "192M"
          });
        })
        .then((instance) => {
          entry.instance = instance?.ready ? instance : null;
          if (!entry.instance) entry.error = entry.error || (hasRustWispBinary() ? "Rust Wisp could not start for this VPN." : "Rust Wisp (finalwisp) is not installed on this server.");
          return entry.instance;
        })
        .catch((error) => {
          entry.instance = null;
          entry.error = error?.message || "Rust Wisp could not start for this VPN.";
          logger.warn?.(`Polestar VPN (${entry.profile.id}): ${entry.error}`);
          return null;
        })
        .finally(() => { entry.promise = null; });
    }
    return entry.promise;
  }

  async function connect(id) {
    const entry = entries.get(id);
    if (!entry) throw new Error("That VPN server is not configured.");
    entry.error = "";
    const instance = await ensureInstance(entry);
    if (!instance?.ready) throw new Error(entry.error || "Rust Wisp could not start for this VPN.");
    const now = Date.now();
    if (!entry.ip || now - entry.ipCheckedAt > IP_CACHE_MS) {
      try {
        entry.ip = await probeExit(entry.profile.proxy);
        entry.ipCheckedAt = now;
      } catch (error) {
        entry.error = error?.message || "Could not check the VPN exit IP.";
        throw new Error(entry.error);
      }
    }
    logger.log?.(`Polestar VPN: ${entry.profile.name} (${entry.profile.location}) connected as ${entry.ip}`);
    return { id: entry.profile.id, ip: entry.ip, connected: true };
  }

  async function proxyUpgrade(id, request, socket, head) {
    const entry = entries.get(id);
    if (!entry) { socket.destroy(); return; }
    try {
      const instance = await ensureInstance(entry);
      if (socket.destroyed) return;
      if (instance?.ready) instance.proxyUpgrade(request, socket, head);
      else socket.destroy();
    } catch {
      socket.destroy();
    }
  }

  function stopAll() {
    for (const entry of entries.values()) {
      try { entry.instance?.stop?.(); } catch {}
      try { const closing = entry.normalizer?.close?.(); if (closing?.catch) closing.catch(() => {}); } catch {}
      entry.normalizer = null;
    }
  }

  return { list, connect, proxyUpgrade, stopAll };
}
