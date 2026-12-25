// Optional Rust Wisp backend for Scramjet, Ultraviolet, InvisiProxy and WebBlox.
// It runs finalwisp (https://github.com/theogbob/finalwisp) on 127.0.0.1 and
// tunnels the same-origin /wisp/ WebSocket upgrades to it, so browsers keep
// using /wisp/ while the Wisp work runs in Rust instead of wisp-js.
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = "127.0.0.1";
const READY_TIMEOUT_MS = 5000;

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

function waitForPort(port, alive) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  return new Promise((resolve) => {
    const attempt = () => {
      if (!alive()) { resolve(false); return; }
      const socket = net.connect({ host: HOST, port });
      socket.setTimeout(400);
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (ok) resolve(true);
        else if (!alive() || Date.now() >= deadline) resolve(false);
        else setTimeout(attempt, 100);
      };
      socket.once("connect", () => finish(true));
      socket.once("timeout", () => finish(false));
      socket.once("error", () => finish(false));
    };
    attempt();
  });
}

// Tunnel one WebSocket upgrade to finalwisp over a raw TCP socket. Node only
// copies bytes here, so the Wisp packet handling stays in Rust. The request
// path is rewritten to /wisp/ because finalwisp accepts Wisp on any path that
// ends with a slash, including the /invisiproxy/wisp route.
function proxyUpgrade(request, socket, head, port) {
  const upstream = net.connect({
    host: HOST,
    port,
    readableHighWaterMark: 262144,
    writableHighWaterMark: 262144
  });
  upstream.setNoDelay(true);
  socket.setNoDelay(true);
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

export async function startRustWisp() {
  const binary = resolveBinary();
  if (!binary) return null;
  let port;
  try { port = await reservePort(); } catch { return null; }
  // finalwisp's defaults are already its fastest settings: one worker per CPU,
  // BBR congestion control, splice()/MSG_ZEROCOPY copy avoidance, UDP GRO/GSO,
  // and no rate limits. --preset none makes the "no limits" choice explicit.
  const args = [
    "--host", HOST,
    "--port", String(port),
    "--preset", "none",
    "--trusted-proxy", HOST,
    "--log-level", "warn",
    "--drain-secs", "2"
  ];
  let exited = false;
  let ready = false;
  const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"], env: process.env });
  child.on("error", (error) => {
    exited = true;
    ready = false;
    console.warn(`Polestar: Rust Wisp (${binary}) could not start: ${error.message}`);
  });
  child.on("exit", (code, signal) => {
    const wasReady = ready;
    exited = true;
    ready = false;
    if (wasReady) console.warn(`Polestar: Rust Wisp stopped (${signal || code}); new Wisp connections use wisp-js.`);
  });
  child.stderr?.on("data", (chunk) => {
    const line = String(chunk).trim();
    if (line) console.warn(`[finalwisp] ${line}`);
  });
  const started = await waitForPort(port, () => !exited);
  if (!started) {
    try { child.kill("SIGKILL"); } catch {}
    console.warn(`Polestar: Rust Wisp (${binary}) did not become ready; using wisp-js.`);
    return null;
  }
  ready = true;
  return {
    binary,
    port,
    get ready() { return ready && !exited; },
    proxyUpgrade(request, socket, head) { proxyUpgrade(request, socket, head, port); },
    stop() {
      if (exited) return;
      try { child.kill("SIGTERM"); } catch {}
      const timer = setTimeout(() => {
        if (!exited) { try { child.kill("SIGKILL"); } catch {} }
      }, 3000);
      timer.unref?.();
    }
  };
}
