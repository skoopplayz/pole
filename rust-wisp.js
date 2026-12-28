// Optional Rust Wisp backend for Scramjet, Ultraviolet, InvisiProxy and WebBlox.
// It runs finalwisp (https://github.com/theogbob/finalwisp) on 127.0.0.1 and
// tunnels the same-origin /wisp/ WebSocket upgrades to it, so browsers keep
// using /wisp/ while the Wisp work runs in Rust instead of wisp-js.
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = "127.0.0.1";
const READY_TIMEOUT_MS = 5000;
// Big socket buffers keep Node's byte copy from throttling fast Wisp streams.
const HIGH_WATER_MARK = 1024 * 1024;

export function hasRustWispBinary() { return Boolean(resolveBinary()); }

function resolveBinary() {
  const candidates = [
    process.env.RUST_WISP_BIN,
    path.join(__dirname, "bin", "finalwisp"),
    "/usr/local/bin/finalwisp"
  ].filter(Boolean);
  for (const candidate of candidates) {
    try { accessSync(candidate, constants.X_OK); return candidate; } catch {}
  }
  return null;
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, HOST, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// RUST_WISP_PORT fixes finalwisp's TCP port so Nginx or Caddy can proxy /wisp/
// directly to it. RUST_WISP_SOCKET fixes its Unix socket path instead.
function configuredPort() {
  if (!process.env.RUST_WISP_PORT) return null;
  const port = Number(process.env.RUST_WISP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.warn("Polestar: RUST_WISP_PORT must be between 1 and 65535; using a random port.");
    return null;
  }
  return port;
}

function canConnect(options, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = net.connect(options);
    socket.setTimeout(timeoutMs);
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

function waitForPort(port, alive) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  return new Promise((resolve) => {
    const attempt = async () => {
      if (!alive()) { resolve(false); return; }
      if (await canConnect({ host: HOST, port })) { resolve(true); return; }
      if (!alive() || Date.now() >= deadline) { resolve(false); return; }
      setTimeout(attempt, 100);
    };
    void attempt();
  });
}

function connectOptions(endpoint) {
  return {
    ...(endpoint.socketPath ? { path: endpoint.socketPath } : { host: HOST, port: endpoint.port }),
    readableHighWaterMark: HIGH_WATER_MARK,
    writableHighWaterMark: HIGH_WATER_MARK
  };
}

// Tunnel one WebSocket upgrade to finalwisp over a raw socket. Node only copies
// bytes here, so the Wisp packet handling stays in Rust. The Unix socket path is
// used when finalwisp supports it, which removes the loopback TCP hop. The
// request path is rewritten to /wisp/ because finalwisp accepts Wisp on any
// path that ends with a slash, including the /invisiproxy/wisp route.
function proxyUpgrade(request, socket, head, endpoint) {
  const upstream = net.connect(connectOptions(endpoint));
  upstream.setNoDelay(true);
  socket.setNoDelay(true);
  if (endpoint.port) upstream.setKeepAlive(true, 30000);
  socket.setKeepAlive(true, 30000);
  let closed = false;
  const closeBoth = () => {
    if (closed) return;
    closed = true;
    upstream.destroy();
    socket.destroy();
  };
  upstream.on("error", closeBoth);
  socket.on("error", closeBoth);
  socket.on("close", () => { if (!closed) { closed = true; upstream.destroy(); } });
  upstream.on("close", () => { if (!closed) { closed = true; socket.destroy(); } });
  upstream.on("connect", () => {
    const target = request.url && request.url.startsWith("/") ? request.url : "/wisp/";
    const lines = [`${request.method || "GET"} ${target} HTTP/1.1`];
    const raw = request.rawHeaders || [];
    for (let i = 0; i < raw.length; i += 2) {
      if (String(raw[i]).toLowerCase() === "x-forwarded-for") continue;
      lines.push(`${raw[i]}: ${raw[i + 1]}`);
    }
    const remote = String(socket.remoteAddress || "").replace(/^::ffff:/, "");
    if (remote) lines.push(`X-Forwarded-For: ${remote}`);
    upstream.write(lines.join("\r\n") + "\r\n\r\n");
    if (head && head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
}

function warnAboutTcpCongestion() {
  if (process.platform !== "linux") return;
  try {
    const available = readFileSync("/proc/sys/net/ipv4/tcp_available_congestion_control", "utf8");
    if (!/\bbbr\b/.test(available)) {
      console.warn("Polestar: tcp_bbr is not loaded; finalwisp cannot use BBR. Load it with deploy/sysctl-10g.conf for faster Wisp downloads.");
    }
  } catch {}
}

export async function startRustWisp({ upstream = "", label = "", workers = null, memBudget = "" } = {}) {
  const binary = resolveBinary();
  if (!binary) return null;
  const name = label ? `Rust Wisp (${label})` : "Rust Wisp";
  warnAboutTcpCongestion();
  // RUST_WISP_PORT and RUST_WISP_SOCKET belong to the main Wisp backend.
  // Per-VPN instances always use their own random port and socket path.
  const fixedPort = label ? null : configuredPort();
  let port;
  if (fixedPort) port = fixedPort;
  else { try { port = await reservePort(); } catch { return null; } }
  const fixedSocket = process.env.RUST_WISP_SOCKET && !label ? path.resolve(process.env.RUST_WISP_SOCKET) : "";
  const socketPath = fixedSocket || path.join(os.tmpdir(), `polestar-wisp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.sock`);
  if (fixedSocket) {
    try { mkdirSync(path.dirname(socketPath), { recursive: true }); } catch { return null; }
  }
  const socketPreexisting = existsSync(socketPath);
  // finalwisp's defaults are its fastest settings: one worker per CPU, BBR
  // congestion control, splice() copy avoidance, UDP GRO/GSO, and no rate
  // limits. --preset none makes the "no limits" choice explicit. The Unix
  // listener and a larger stream count add headroom for fast parallel browsing.
  const args = [
    "--host", HOST,
    "--port", String(port),
    "--listen-unix", socketPath,
    "--unix-mode", "600",
    "--preset", "none",
    "--trusted-proxy", HOST,
    "--max-streams-per-conn", "4096",
    "--log-level", "warn",
    "--drain-secs", "2"
  ];
  if (workers) args.push("--workers", String(workers));
  if (memBudget) args.push("--mem-budget", memBudget);
  if (upstream) {
    args.push("--upstream", upstream, "--connect-timeout", "20");
    if (/^socks5h:/i.test(upstream)) args.push("--upstream-trust-dns");
  }
  let exited = false;
  let ready = false;
  let endpoint = { port };
  const cleanupSocket = () => {
    if (socketPreexisting) return;
    try { rmSync(socketPath, { force: true }); } catch {}
    try { rmSync(`${socketPath}.lock`, { force: true }); } catch {}
  };
  const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"], env: process.env });
  child.on("error", (error) => {
    exited = true;
    ready = false;
    cleanupSocket();
    console.warn(`Polestar: ${name} (${binary}) could not start: ${error.message}`);
  });
  child.on("exit", (code, signal) => {
    const wasReady = ready;
    exited = true;
    ready = false;
    cleanupSocket();
    if (wasReady) console.warn(`Polestar: ${name} stopped (${signal || code})${label ? "; VPN streams fail until it reconnects." : "; new Wisp connections use wisp-js."}`);
  });
  child.stderr?.on("data", (chunk) => {
    const line = String(chunk).trim();
    if (line) console.warn(`[finalwisp] ${line}`);
  });
  const started = await waitForPort(port, () => !exited);
  if (!started) {
    try { child.kill("SIGKILL"); } catch {}
    cleanupSocket();
    console.warn(`Polestar: ${name} (${binary}) did not become ready${label ? "; VPN streams fail." : "; using wisp-js."}`);
    return null;
  }
  if (await canConnect({ path: socketPath })) endpoint = { socketPath };
  ready = true;
  return {
    binary,
    port,
    get ready() { return ready && !exited; },
    get socket() { return Boolean(endpoint.socketPath); },
    proxyUpgrade(request, socket, head) { proxyUpgrade(request, socket, head, endpoint); },
    stop() {
      if (exited) return;
      try { child.kill("SIGTERM"); } catch {}
      const timer = setTimeout(() => {
        if (!exited) { try { child.kill("SIGKILL"); } catch {} }
        cleanupSocket();
      }, 3000);
      timer.unref?.();
    }
  };
}
