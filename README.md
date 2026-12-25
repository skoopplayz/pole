# Polestar

## First-run setup and data controls

The first launch shows a setup window to pick the search engine and appearance. Settings keeps both choices editable later, and **Clear all data** resets them.

Settings → Privacy adds **Always open in about:blank** (when Polestar opens, it moves into an `about:blank` browser tab so the address bar shows `about:blank`; new tabs still show the start page; allow pop-ups for Polestar if the browser blocks the new tab, or click the page once to retry), **Clear cache** (deletes stored site files and keeps settings) and **Clear all data** (removes settings, favorites, tabs, recent pages, cache, IndexedDB and the service worker, then reloads). System pages (`polestar://...` and `about:blank`) cannot be favorited. Extension setup and welcome pages never open in a tab. Text, icons and buttons adapt to every theme, including Light · White.

## Cloud library

Cloud defaults to the read-only Ottaplay catalog. Search game names or labels, then open Ottaplay to sign in and select the game there. The Ottaplay provider does not create accounts or start paid sessions. Catalog availability and streaming are controlled by Ottaplay. The optional Kyro Cloud backend below can create Ottaplay accounts and start sessions.

Open **Cloud** in the sidebar or enter `polestar://cloud`. The library fetches Astra's live public catalog and cover images through the selected Wisp transport. Search, categories, and saved favorites work locally. Each game opens Astra's native `/embed/astra/<embedId>` launch page inside the proxy, keeping the game name in the top bar and saved tab state.

### Kyro Cloud

This repository includes the full [Kyro Cloud](https://github.com/algebra2day/Kyro-Cloud/tree/main/kyro-cloud) backend in [`kyro-cloud/`](kyro-cloud/README.md). Its container image runs Tor, the `malq` temporary mail API and the Kyro Node server together. Kyro serves the Ottaplay catalog, creates a new Ottaplay account for each launch, manages 20-minute game sessions, relays WebRTC signaling at `/otta/v1/signal/:id` and serves the launcher at `/kyro/launcher.html`.

To use a public Kyro Cloud service, deploy `kyro-cloud/` (see [Northflank](#northflank) below) and set its HTTPS origin on Polestar before starting it:

```sh
KYRO_CLOUD_URL=https://your-kyro.example.com npm start
```

The instance must serve `/otta/v1/games` and `/kyro/launcher.html`. Cloud then offers Kyro, Ottaplay and Astra as providers. Selecting a Kyro title opens a full-screen loading screen in Polestar while the Kyro launcher runs in an embedded frame with the game id (`?game=<id>`). Kyro loads the Ottaplay catalog, creates a new Ottaplay account and starts that game automatically. The loading screen shows each step and hides when the stream is ready.

For a private Kyro service in the same project, keep its port project-internal and set the internal address on Polestar:

```sh
KYRO_INTERNAL_URL=http://kyro:3012 npm start
```

Polestar then serves the Kyro launcher at `/kyro/launcher.html` and proxies `/otta/v1/*`, the signaling WebSocket and cover images to the private service. Selecting a Kyro title starts the game inside Polestar through this proxy, behind a loading screen. When both variables are set, `KYRO_INTERNAL_URL` wins so the launcher runs through the proxy. Only Polestar's public URL is exposed. On Northflank, use the service name and port (`http://kyro:3012`). In Docker Compose, `kyro` is the service name. For a process on the same host, use `http://127.0.0.1:3012`. The service must listen on its container interface.

Optionally configure a real authorized session page for each game:

```sh
KYRO_INTERNAL_URL=http://kyro:3012 \
KYRO_LAUNCH_URL_TEMPLATE='https://sessions.example.com/games/{id}' npm start
```

Replace the example with the supported HTTPS session URL. Without a launch template or the private launcher, selecting a game shows a setup notice.

Kyro creates Ottaplay accounts and starts sessions on Ottaplay's servers; account creation, paid memberships, region limits and streaming are controlled by Ottaplay. Kyro uses Tor and an unauthenticated temporary mail service for signup, so deploy it only where that use is permitted. The linked project has no detected repository license, so review its terms before deploying it.

Astra still handles region selection, queues, authentication, session limits, and streaming. The integration does not bypass its checks or guarantee provider availability. HTTP/WebSocket requests use the proxy; native WebRTC media connectivity depends on the browser and network. Sapphire extensions are not available after switching a tab to Ultraviolet.

Both address bars use debounced, cancellable search suggestions through Wisp. Known search-result URLs display their query while navigation and bookmarks retain the actual URL.

Open Settings → General → Extension catalog to install the official Chromium release of [uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home/releases), the MV3 build from the uBlock Origin team. Polestar installs uBlock Origin Lite automatically on first launch (once per browser profile). If you remove it, install it again from the catalog. Classic uBlock Origin uses Manifest V2 background pages, which Sapphire does not run, so the catalog uses uBlock Origin Lite. Extensions run through Sapphire, not native Chrome; compatibility varies. Reload open sites after installation. Restart the server after updating dependencies or routes.

Drag the sidebar's right edge to resize; click the edge to collapse or expand. Drag a tab near the collapsed edge to expand it. Tabler icons are served locally from the installed package.

## Sapphire extensions

More → Extensions opens the catalog. Enable, disable, or remove installed extensions there. Extensions may access visited sites; only install ones you trust.

The browser bundle `public/sapphire.js` is checked in for production Docker builds. After changing Sapphire or its entry point, run `npx esbuild sapphire-entry.ts --bundle --format=esm --platform=browser --outfile=public/sapphire.js --minify`. `package.json` overrides Sapphire's older controller peer so Sapphire uses the pinned Scramjet 2.1.0 controller (0.1.0); the checked-in bundle talks to `$scramjetController`. Restart the server after dependency changes and reload Polestar. Permission requests are denied by default; extensions requiring additional permissions or unsupported browser UI may not work.

## Bare compatibility

Set a strong `BARE_TOKEN` environment variable to enable the separate TOMP Bare endpoint at `/bare/`. Bare HTTP and WebSocket requests must include `Authorization: Bearer <token>`. It is disabled by default. Use a trusted server-side client; never embed the token in public JavaScript. Scramjet's Libcurl and Epoxy transports continue to use Wisp, not Bare.

The Chrome Web Store link opens the catalog in Polestar. A web page cannot install or execute Chrome extensions; supporting extension APIs requires a separate browser runtime. [Chemical](https://github.com/chemicaljs/chemical) is a separate Svelte proxy application, not a Chrome extension runtime.

A vertical-tab browser shell using Scramjet 2.1.0, Epoxy (default) or Libcurl transports, and a Rust (finalwisp) or Node (wisp-js) Wisp backend. Requires a long-running Node server or Docker container, not static hosting or short-lived serverless functions.

## Run locally

Use Node 22 LTS (the Docker image pins the same major version):

```sh
npm ci
npm start
```

Open `http://localhost:8080`. After changing server dependencies or routes, restart the server and reload the browser. HTTPS is required away from localhost for service workers and cross-origin isolation. The host must preserve the COOP/COEP headers set by Express.

```sh
docker build -t polestar .
docker run --rm -p 8080:8080 polestar
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP and WebSocket listen port; honors platform-assigned ports. |
| `HOST` | `0.0.0.0` | Bind address; keep this for containers. |
| `WISP_URL` | unset | Optional public `wss://your-wisp.example/wisp/` endpoint for new profiles. Never put secrets here: this value is sent to the browser. |
| `RUST_WISP_BIN` | `bin/finalwisp` or `/usr/local/bin/finalwisp` if present | Path to a [finalwisp](https://github.com/theogbob/finalwisp) Rust Wisp binary. Polestar runs it on `127.0.0.1` and tunnels `/wisp/` upgrades to it. Without it, the bundled wisp-js server handles `/wisp/`. |
| `RUST_WISP_PORT` | unset (random port) | Fixed finalwisp TCP port on `127.0.0.1`. Set it when Nginx or Caddy proxies `/wisp/` directly to finalwisp. |
| `RUST_WISP_SOCKET` | unset (temp socket) | Fixed finalwisp Unix socket path. Use it when a reverse proxy shares the socket instead of TCP. |

With no `WISP_URL`, browsers use the current deployment's `/wisp/`, automatically choosing `wss://` on HTTPS and `ws://` on localhost. No hard-coded third-party demo server is required. Existing saved settings are preserved: choose **Settings → General → Use this host’s Wisp → Save changes** to migrate an older profile. A custom endpoint must actually implement Wisp, allow your origin, and accept TCP streams. Use its exact path; trailing slashes are normalized. Both transports require an endpoint without query parameters or embedded credentials.

`GET /health` is a process health check, not proof an external Wisp server or destination website is reachable. `GET /api/config` provides only the public default endpoint. Both transports and their WASM assets are served locally under `/epoxy/` and `/libcurl/`.

### Reverse proxy (Nginx or Caddy)

Node's `/wisp/` tunnel is enough on Northflank, Render, Fly.io and other hosts that expose one port. To remove the Node byte-copy hop on your own VPS, put Nginx or Caddy in front and send `/wisp/` and `/invisiproxy/wisp/` WebSocket upgrades directly to finalwisp:

1. Start Polestar with a fixed finalwisp port: `RUST_WISP_PORT=6001 npm start` (or set `RUST_WISP_PORT=6001` in the service environment).
2. Use [`deploy/nginx.conf`](deploy/nginx.conf) or [`deploy/Caddyfile`](deploy/Caddyfile) as the starting point. Set your domain and TLS paths. Nginx or Caddy must share the host or container network namespace with Polestar because finalwisp listens on `127.0.0.1:6001`.
3. Keep `/` (HTTP, service worker, Kyro WebSocket `/otta/v1/signal/*`) on Node at `127.0.0.1:8080`.
4. Reload the proxy and check `GET /health` for `"wispBackend":"finalwisp"`. If `RUST_WISP_PORT` is not set (or finalwisp cannot bind), Polestar keeps using wisp-js and direct proxy requests to port 6001 fail.

Instead of a fixed port, set `RUST_WISP_SOCKET=/run/polestar/wisp.sock` and point `proxy_pass http://unix:/run/polestar/wisp.sock;` (Nginx) or `reverse_proxy unix//run/polestar/wisp.sock` (Caddy) at that socket. The socket directory must be writable by the Polestar user.

### 10 Gbps VPS tuning (4 cores, 8 GB RAM, 10 Gigabit port)

This hardware is enough for finalwisp, but the network path must also be tuned. Apply these steps on the VPS:

1. Load BBR and the kernel settings in [`deploy/sysctl-10g.conf`](deploy/sysctl-10g.conf):

   ```sh
   sudo cp deploy/sysctl-10g.conf /etc/sysctl.d/99-polestar-10g.conf
   echo tcp_bbr | sudo tee /etc/modules-load.d/tcp_bbr.conf
   sudo modprobe tcp_bbr
   sudo sysctl --system
   sysctl net.ipv4.tcp_congestion_control
   ```

   `sysctl net.ipv4.tcp_congestion_control` must print `bbr`. Wisp sends every browser tab over one TCP connection, so CUBIC's slow restart after idle can lower speed a lot. finalwisp enables BBR per connection when `tcp_bbr` is loaded. Polestar logs a warning at startup if BBR is missing on Linux.
2. Run Polestar with `RUST_WISP_PORT=6001` and put Nginx or Caddy in front with [`deploy/nginx.conf`](deploy/nginx.conf) or [`deploy/Caddyfile`](deploy/Caddyfile). This sends `/wisp/` directly to finalwisp and removes Node's byte copy. For Nginx, also set `worker_processes auto;`, `worker_rlimit_nofile 1048576;`, `worker_connections 65535;`, and `multi_accept on;` in the main `nginx.conf`. Raise the Docker file descriptor limit with `--ulimit nofile=1048576:1048576`.
3. finalwisp uses one worker per CPU (4 here) and an automatic memory budget (half of host RAM, about 4 GB). Keep `--max-streams-per-conn 4096` and do not add rate limits unless you need them.
4. Test the raw server port and the proxy separately. A native download on the VPS checks the 10 Gigabit port:

   ```sh
   curl -sS -o /dev/null --max-time 15 -w '%{speed_download}\n' 'https://speed.cloudflare.com/__down?bytes=200000000' | awk '{printf "%.1f Mbps\n", $1*8/1000000}'
   ```

   Then test in Polestar with a new tab. If the native test is fast but Polestar is slow, the limit is in the browser connection or CPU, not the port. Speedtest.net opens several connections, but they all share one Wisp WebSocket per browser tab, and Epoxy does TLS in browser WebAssembly. Test both Epoxy and Libcurl, close other tabs and heavy extensions, and check client CPU during the test. One browser tab will not reach 10 Gbps; the port is shared and the browser side adds work.
5. Watch the 4000 GB monthly allowance: at a steady 10 Gbps it lasts about 53 minutes. Over 30 days, 4000 GB averages about 12.3 Mbps, so the 10 Gigabit port is a peak rate, not a sustained allowance. Check the provider's fair-use and throttling rules if speed stays near 25 Mbps after tuning.

## Rust Wisp and proxy speed

Polestar uses [finalwisp](https://github.com/theogbob/finalwisp), a multi-threaded Rust Wisp server, when its binary is present at `bin/finalwisp`, `/usr/local/bin/finalwisp`, or `RUST_WISP_BIN`. The Docker image downloads finalwisp v2.1.0 for Linux x86_64 during the build with `node scripts/fetch-finalwisp.mjs`. On macOS or ARM, build or download a Rust Wisp binary and point `RUST_WISP_BIN` at it; without one, Polestar falls back to its bundled wisp-js server.

Polestar starts finalwisp on `127.0.0.1` with `--preset none` (no rate limits), one worker per CPU, and finalwisp's auto-tuned speed defaults (BBR, zero-copy, UDP GRO/GSO). It also opens a Unix socket, and Node tunnels `/wisp/` upgrades over that socket with 1 MiB socket buffers when finalwisp supports it. The wisp-js fallback raises its Wisp upload window (`wisp.options.send_buffer_size = 512`), and the HTTP server uses 1 MiB socket buffers with TCP keepalive. Scramjet 2.1.0, Ultraviolet, InvisiProxy, and WebBlox all keep using the same-origin `/wisp/` URL. `GET /health` reports `wispBackend` as `finalwisp` or `wisp-js`.

For faster Scramjet loads, Epoxy (default) uses a 256 KiB read buffer and Wisp v2 on this host, and Libcurl uses a 128 active / 64 cached / 32 per-host connection pool. Scramjet tabs also install `HttpCachePlugin` from `@mercuryworkshop/scramjet-utils`, which caches responses that allow HTTP caching. Speed still depends on server CPU, the network port, the browser's WebAssembly TLS work, and how many TCP connections the hosting edge allows. One browser tab uses one Wisp WebSocket, so a single speed test can be limited by one TCP connection. On Linux hosts, load `tcp_bbr` and raise the TCP buffer limits for 10 Gbps links; finalwisp reads these kernel settings automatically. These settings do not guarantee a fixed speed.

Settings → Cloud adds **Cloud stream quality** (Standard, High, Very-High, or Top). Higher grades use more cloud bandwidth and server resources. Ottaplay can refuse higher grades on new accounts, so the stream falls back to Standard when that happens. Adaptive stream quality still lowers and raises the grade around the selected target.

## Deployment

Connect your copy of this repository to the platform. These configurations prepare deployment; they do not create an account, purchase resources, or publish automatically. Review the host's current pricing, bandwidth limits, and acceptable-use policy before running a proxy. No persistent disk is needed; tabs, settings, recents, and bookmarks live in the browser.

### Render

Create a Blueprint from this repository using `render.yaml`. It builds the Dockerfile and checks `/health`. Alternatively create a Docker Web Service with port `8080`. The included Blueprint requests the free plan; choose another plan if it is unavailable or unsuitable. Use the generated HTTPS URL. A sleeping instance may need a wake-up request followed by **Retry connection**.

Official guide: [Render Express deployment](https://render.com/docs/deploy-node-express-app).

### Koyeb

Create a Web Service from this repository, select the **Dockerfile** builder, expose port **8080 / HTTP**, route `/` to that port, and configure an HTTP health check at `/health`. Set `PORT=8080` and `HOST=0.0.0.0`. Keep the Docker command; don't override it with a static-site command. Open the generated HTTPS domain.

Official guide: [Koyeb health checks](https://www.koyeb.com/docs/run-and-scale/health-checks).

### Railway

Create a service from this GitHub repository. Railway detects the Dockerfile. In service settings configure health check `/health`, generate a public domain, and route it to the listening `PORT` (or explicitly set `PORT=8080` and target port 8080). Leave the start command unset to use the Docker CMD. WebSocket upgrades use the same service and port as HTTP.

This repository deliberately does not add a legacy `railway.json`: Railway's [configuration documentation](https://docs.railway.com/config-as-code/reference) marks Config as Code deprecated, with legacy support ending December 1, 2026. Docker plus service settings avoids that dependency.

### Fly.io

Install/authenticate the official Fly CLI, then create your own globally unique app name:

```sh
fly apps create YOUR_UNIQUE_APP_NAME
fly deploy --app YOUR_UNIQUE_APP_NAME
```

The provided `fly.toml` uses the Dockerfile, internal port 8080, HTTPS, `/health`, and a 512 MB shared VM. Pass `--app` because the shared template intentionally contains no account-specific app name. Its minimum running count is zero: expect a cold start after autostop. To keep a machine running, set `min_machines_running = 1` (additional charges can apply).

Official reference: [Fly app configuration](https://fly.io/docs/reference/configuration/).

### Northflank

Deploy Polestar and Kyro Cloud as two services in one Northflank project.

**Polestar service**

1. Create a combined service from this repository.
2. Build: choose **Dockerfile**, Dockerfile path `/Dockerfile`, build context `/`.
3. Ports: expose port `8080` as HTTP and public. Northflank detects `EXPOSE 8080`; generate a public domain and open its HTTPS URL.
4. Health check: add an HTTP readiness probe at `/health` on port `8080`.
5. Runtime variables: set `KYRO_INTERNAL_URL=http://kyro:3012` to use the private Kyro service in the same project through Polestar's proxy (recommended), or set `KYRO_CLOUD_URL` to a public Kyro HTTPS origin. If both are set, `KYRO_INTERNAL_URL` wins. The image already sets `HOST=0.0.0.0` and `PORT=8080`.

**Kyro Cloud service**

1. In the same project, create a second combined service from this repository and name it `kyro` (the internal hostname uses the service name).
2. Build: choose **Dockerfile**, Dockerfile path `/kyro-cloud/Dockerfile`, build context `/kyro-cloud`.
3. Ports: expose port `3012` as HTTP. Keep the port project-internal and set `KYRO_INTERNAL_URL=http://kyro:3012` on Polestar, so the launcher and every Kyro request run through the Polestar proxy. A public Kyro port with `KYRO_CLOUD_URL` is optional.
4. Health check: add an HTTP readiness probe at `/otta/v1/health` on port `3012`.
5. Runtime variables (optional): `KYRO_DATA_DIR=/data`, `PROXY` (outbound proxy for `malq` mail-provider requests). Sessions always use Standard quality. The image sets `PORT=3012` and `HOST=0.0.0.0`.
6. Resources: Chromium, Tor, Bun and Node run in this container. Use at least 1 GB RAM, 1 vCPU and 2 GB RAM if two signups can run at once (each signup starts Chromium). Kyro allows 20 sessions and 2 account creations at once, and each launch creates a new account.
7. Persistent volume (optional): attach a volume at `/data` to keep `games-cache.json` between deployments. Without a writable volume, Kyro caches games in memory and falls back to `/tmp`.

Choosing the **InvisiProxy LTS** proxy engine adds no extra Northflank service: Polestar serves the bundled InvisiProxy LTS assets at `/invisiproxy/` and sends its Wisp traffic through `/invisiproxy/wisp/` on the same Polestar service. HTTP ports on Northflank support WebSockets, which Polestar needs for `/wisp/`, `/invisiproxy/wisp/`, and Kyro needs for `/otta/v1/signal/*`. Northflank ends HTTPS at its edge, and Kyro builds the signaling URL from `X-Forwarded-Proto` and the forwarded host. Kyro has no built-in sign-in, so a public Kyro port lets anyone who finds it start sessions; choose the private service if you do not want that. These steps prepare the services but do not create or publish them. Review Northflank's current compute plans, bandwidth limits and acceptable-use policy before deploying.

### Glitch

Glitch cannot host this app: [its project hosting ended July 8, 2025](https://blog.glitch.com/post/changes-are-coming-to-glitch/). Use one of the four options above instead; the old Glitch free-hosting table is no longer accurate.

## Proxy engine

Choose **Settings → General → Proxy engine**. The choice is saved in settings and applies to open and new HTTP(S) tabs.

- **Scramjet** (default) runs the bundled Scramjet controller. Extensions and Kyro Cloud use Scramjet tabs only.
- **Ultraviolet (UV)** runs the built-in Ultraviolet proxy over the same Wisp transport. Switching reloads open HTTP(S) tabs in the new engine; backend system pages stay open.
- **InvisiProxy LTS** runs inside normal Polestar tabs through the bundled InvisiProxy LTS assets in `public/invisiproxy/`. Polestar serves those assets at `/invisiproxy/` and routes `/invisiproxy/wisp/` WebSocket upgrades to the same Wisp server. Polestar's tab bar, address bar and back/reload controls drive each InvisiProxy tab. This mode needs no extra service or container on Northflank; the existing Polestar service is enough. These tabs work like normal HTTP(S) tabs and can be favorited. The bundled InvisiProxy LTS files come from the InvisiProxy LTS project and are licensed under AGPL-3.0 (see `public/invisiproxy/LICENSE`).
- **PowerMouse** runs inside normal Polestar tabs through the bundled [STomp](https://github.com/Fracital/powerMouse) controller (`@sysce/stomp`), served at `/stomp/`. It uses the selected Wisp transport (Libcurl or Epoxy). Polestar's tab bar, address bar and back/forward/reload controls drive each PowerMouse tab, and new-window links open in a new Polestar tab. If a site cannot load, the error page offers **Try again** and **Open with Ultraviolet**. Extensions run only in Scramjet tabs. STomp is licensed under GPL-3.0.

## Roblox (WebBlox)

Polestar runs Roblox in the browser with WebBlox, Roblox's WebAssembly web client. The host page is `/blox/` (`webblox/`), and the engine files are served from `vendor/webblox/engine/` (downloaded by `scripts/fetch-webblox.mjs`, or from `setup.rbxcdn.com` if missing). Native or desktop WebBlox builds cannot run in a browser or behind Scramjet.

Scramjet handles proxied pages. A Scramjet frame plugin catches `roblox.com` launch links (`roblox-player:`, `roblox://`, `/games/start`) and opens the internal Roblox tab, which loads `/blox/` directly with its own service worker (scope `/blox/`) and does not pass the 100 MB engine through Scramjet rewriting. Sign-in is custom and stays inside `/blox/`: use Quick sign in (show a code, approve it in Account Settings → Quick Login or scan the QR code on a device that is already signed in) or type a Roblox username and password. Quick sign in only works when the Polestar server and the approving device are on the same network. When Roblox asks for a security check or cannot match the network, use **Sign in on the Roblox page**: it opens the proxied Roblox login in a Polestar tab, and `/blox/` takes the new session from the Scramjet cookie jar. A pasted `.ROBLOSECURITY` cookie also works.

- **Cross-origin isolation:** `/blox/` sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so the engine can use `SharedArrayBuffer` and worker threads. Polestar sends the same headers, and the Scramjet service worker adds them to proxied documents. Service workers and isolation need HTTPS or localhost.
- **Requests:** the `/blox/` service worker sends requests to `*.roblox.com` and `*.rbxcdn.com` to the host page, which sends them over Epoxy and Wisp with the Roblox session attached. Engine flags come from the pinned `PinnedFlags.json`.
- **Game traffic:** the engine's WebTransport client is replaced by a WebSocket tunnel to `/wt-ws/`. The server opens the real QUIC/WebTransport session over UDP to Roblox's `qdmux.roblox.com` gateway. Game joins keep the engine's own `Roblox/Web` user agent, so Roblox picks a server behind the qdmux gateway and fills `joinScript.gameFqdn`; the fallback name uses the 32-hex token, 8-hex addresses and 4-hex port. The first hello datagram is capped at 1149 bytes. Error 279 means the game-server connection failed; try Reload or another game. The Wisp server also enables its UDP extension (`allow_udp_streams`) for Wisp v2 clients. The host firewall must allow outbound UDP.
- **Transports:** `/blox/` uses Epoxy over Wisp. Scramjet uses the selected Epoxy or Libcurl transport over Wisp.
- **Browser and host:** use a Chromium browser with enough RAM for the 100 MB+ WASM module and its workers. A clean Wisp server IP helps: Roblox rate-limits some datacenter IPs with HTTP 429, 403 or CAPTCHA pages.

## Epoxy and Libcurl

Choose **Settings → General → Proxy transport**. **Epoxy** is the default; **Libcurl** stays selectable. The application imports the selected engine directly into the Scramjet 2.1.0 controller; it does not pass `epoxy` as Libcurl's internal transport type. Libcurl explicitly uses its `wisp` backend. Epoxy uses Wisp v2 when the Wisp endpoint is on this host (finalwisp and wisp-js both support v2) and Wisp v1 for external endpoints, without requiring a UDP extension.

Changing transport validates the Wisp handshake before installing the new engine, then reloads existing frames so their old WebSockets cannot keep using the previous transport. Tabs remain open, but scroll position and unsaved page forms may reset during this explicit change. Ordinary tab switching does not reload pages. Failed startup can be retried from Settings instead of requiring a cleared browser profile.

Troubleshooting:

- **Module import/MIME/404 errors:** restart the Node service after `npm ci`; verify `/epoxy/index.mjs` and `/libcurl/index.mjs` return JavaScript, not an HTML fallback.
- **Wisp timeout:** verify the exact path, wake the host if sleeping, and click Retry connection. The status badge confirms a Wisp handshake and initialized Scramjet, not that every remote site works.
- **Mixed content:** an HTTPS app must use `wss://`, never `ws://`.
- **SSL connect error / Libcurl code 35:** the destination TLS connection failed. Try the other transport and your own Wisp endpoint. This is not fixed by disabling TLS verification; Polestar does not do so. Some destinations block proxy/datacenter traffic.
- **Scramjet rewriting error:** this project uses Scramjet 2.1.0 with its matching controller. Site-specific rewriting bugs can still occur independently of a healthy transport.

Before exposing an instance publicly, add an authentication/access-control layer that covers **both HTTP and WebSocket upgrades**, plus suitable rate limits. The bundled Wisp server blocks loopback/private destinations by default but is not a complete security boundary or multi-user service. Do not deploy it on a network containing sensitive services without proper network isolation. Hosting compatibility is not a promise that a provider permits public proxies.

## Ads

The Hilltop popunder script runs on the main Polestar page. A Scramjet plugin forwards trusted left clicks from proxied pages to the main page, where Polestar replays a mouse sequence for the popunder script. Its listener is passive and never cancels the click, so links and site scripts keep working. Only trusted left clicks are forwarded.

## Appearance and local features

The Open Sauce Sans SemiBold wordmark is an outlined SVG with a north star, so it doesn't depend on a client font download. Its font license is in `public/licenses/OpenSauceSans-OFL.txt`. Geist and Lucide remain the interface font and icon set.

Appearance includes Aurora (unchanged default), Midnight, Ember, Frost, **Dark · Black**, and **Light · White**, plus glass effects and reduced motion. Cancel restores the saved theme after preview. Bookmarks, editable pinned shortcuts, recent pages, split view, and fullscreen are available; extensions and downloads remain removed. Search suggestions use local recent history. Favicons are fetched through the server from Google's fixed-host favicon service.

## Main files

```text
Dockerfile / .dockerignore    Portable container build
render.yaml                  Render Blueprint
fly.toml                     Fly deployment template
server.js                    Express assets, health/config, Kyro proxy, Wisp upgrade
rust-wisp.js                 Optional finalwisp (Rust Wisp) runner and /wisp/ tunnel
scripts/fetch-finalwisp.mjs  Downloads finalwisp for Linux x86_64 into bin/finalwisp
deploy/nginx.conf            Nginx example: /wisp/ straight to finalwisp, rest to Node
deploy/Caddyfile             Caddy example: /wisp/ straight to finalwisp, rest to Node
deploy/sysctl-10g.conf       Linux BBR and TCP buffer tuning for a 10 Gbps host
kyro-catalog.js              Ottaplay and private Kyro catalog helpers
kyro-proxy.js                Private Kyro HTTP and WebSocket proxy
kyro-cloud/                  Full Kyro Cloud backend (server, launcher, Tor, malq)
kyro-cloud/Dockerfile        Kyro container image for Northflank/Docker
kyro-cloud/entrypoint.sh     Starts Tor, malq and the Kyro server
kyro-cloud/server.js         Kyro API, account signup, sessions, signaling
public/index.html            Browser shell and settings
public/app.js                Tabs and application state
public/transport.js          Engine factory, URL validation, Wisp probe
public/sw.js                 Scramjet service worker
public/style.css             Base styles
public/finish.css            UI polish and optional monochrome themes
public/polestar-logo.svg      Self-contained outlined wordmark
public/licenses/             Font license
```

