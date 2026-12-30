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

A vertical-tab browser shell using Scramjet 2.1.0, Libcurl (default) or Epoxy transports, and a Node (wisp-js) Wisp backend with a Rust (finalwisp) backend that is the default when installed. Requires a long-running Node server or Docker container, not static hosting or short-lived serverless functions.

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
| `RUST_WISP_BIN` | `bin/finalwisp` or `/usr/local/bin/finalwisp` if present | Path to a [finalwisp](https://github.com/theogbob/finalwisp) Rust Wisp binary. finalwisp is on by default in Settings when the binary is present. Polestar starts it on `127.0.0.1` at boot and tunnels `/wisp-rust/` upgrades to it. Without it, the bundled wisp-js server handles both paths. |
| `RUST_WISP_PORT` | unset (random port) | Fixed finalwisp TCP port on `127.0.0.1`. |
| `RUST_WISP_SOCKET` | unset (temp socket) | Fixed finalwisp Unix socket path. |
| `VPN_PROFILES` | unset | JSON array of VPN exits for the toolbar VPN dropdown. Each entry has `id`, `name`, `location` and a `socks5://` or `socks5h://` `proxy` address (for example `socks5h://wireproxy-us:25344`). |
| `VPN_PROFILES_FILE` | unset | Path to a JSON file that holds the same array as `VPN_PROFILES`. Used when `VPN_PROFILES` is unset; mount it read-only into the container. |

With no `WISP_URL`, browsers use the current deployment's `/wisp/`, automatically choosing `wss://` on HTTPS and `ws://` on localhost. No hard-coded third-party demo server is required. Existing saved settings are preserved: choose **Settings → General → Use this host’s Wisp → Save changes** to migrate an older profile. A custom endpoint must actually implement Wisp, allow your origin, and accept TCP streams. Use its exact path; trailing slashes are normalized. Both transports require an endpoint without query parameters or embedded credentials. The **Use Rust Wisp** toggle applies only to the current host’s Wisp endpoint (`/wisp-rust/`) and is on by default when finalwisp is available; saved profiles keep their own setting.

`GET /health` is a process health check, not proof an external Wisp server or destination website is reachable. It reports the active backend in `wispBackend` (`"finalwisp"` while finalwisp is running, otherwise `"wisp-js"`), plus `rustWispAvailable` and `rustWispRunning`. `GET /api/config` provides only the public default endpoint. Both transports and their WASM assets are served locally under `/epoxy/` and `/libcurl/`. Vendor files under `/scram/`, `/stomp/`, `/uv/`, `/baremux/`, `/utils/`, `/controller/`, `/libcurl/`, `/epoxy/`, `/lucide/`, `/tabler/` and `/fonts/geist/` send a 7-day cache header; files in `public/` such as `app.js` and `kyro.js` stay on revalidate.

### Reverse proxy (Nginx or Caddy)

Put Nginx or Caddy in front of Node and send all HTTP and WebSocket requests to `127.0.0.1:8080`. Node serves wisp-js on `/wisp/` and finalwisp on `/wisp-rust/` (the default when finalwisp is installed). Use [`deploy/nginx.conf`](deploy/nginx.conf) or [`deploy/Caddyfile`](deploy/Caddyfile) as the starting point, and set your domain and TLS paths in the proxy. The Caddy example uses `flush_interval -1` and HTTP/1.1 to Node so Wisp, Scramjet and cloud game streams and WebSocket signaling are not buffered.

There is no direct proxy rule for finalwisp in the example configs because Node tunnels `/wisp-rust/` to finalwisp on `127.0.0.1` or its Unix socket. Check `GET /health` for `rustWispRunning` after a user enables the setting.

### VPN exits (wireproxy + WireGuard)

Polestar can send proxied browsing traffic through WireGuard with [wireproxy](https://github.com/windtf/wireproxy). Each VPN exit is a `wireproxy` container on `pole-net` that exposes a SOCKS5 port; Polestar starts one `finalwisp` process per VPN with `--upstream socks5h://… --upstream-trust-dns` through a loopback-only SOCKS5 relay. The relay removes the trailing dot that `finalwisp` adds to remote DNS names (`google.com.` becomes `google.com`) because wireproxy's tunnel DNS does not resolve the dotted form. Target sites then see the VPN IP, not the VPS IP. `finalwisp` refuses UDP with an upstream proxy, so WebRTC and cloud game streams stay direct and are not masked. VPN streams fail closed and never fall back to the VPS IP.

1. Put a WireGuard config from your VPN provider in a folder, for example `/opt/wireproxy/us/wg.conf`. The config needs `AllowedIPs = 0.0.0.0/0, ::/0` and a `DNS =` line for `socks5h` lookups.
2. Add `/opt/wireproxy/us/config` (see [`deploy/vpn/wireproxy.conf.example`](deploy/vpn/wireproxy.conf.example)) with `WGConfig = /etc/wireproxy/wg.conf` and `[Socks5] BindAddress = 0.0.0.0:25344`.
3. Build and run one container per VPN. Do not publish the SOCKS5 port on the host:

   ```sh
   git clone https://github.com/windtf/wireproxy.git /opt/wireproxy/src
   docker build -t wireproxy /opt/wireproxy/src
   docker run -d --name wireproxy-us --network pole-net --restart unless-stopped \
     -v /opt/wireproxy/us:/etc/wireproxy:ro wireproxy
   ```
4. Create a profiles file (see [`deploy/vpn/vpns.example.json`](deploy/vpn/vpns.example.json)) and mount it into Polestar with `-v /opt/polestar-vpns.json:/app/vpns.json:ro -e VPN_PROFILES_FILE=/app/vpns.json`.
5. Restart Polestar. Open a web page: the shield button sits between the extension icons and Favorite. Polestar auto-connects to the first profile (or the saved choice) and the shield turns green when the exit IP check passes. Choose **Change Server** or **Direct** in the dropdown to switch. The choice is saved in the browser; choosing **Direct** stops autoconnect for that browser.

`GET /api/vpn/profiles` lists the configured profiles and their connection state. `POST /api/vpn/connect` with JSON `{"id":"us"}` starts that profile's `finalwisp`, checks the exit IP through `https://api.ipify.org`, and returns `{"ok":true,"ip":"…"}`. `GET /health` also lists `vpnProfiles`.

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

   `sysctl net.ipv4.tcp_congestion_control` must print `bbr`. Wisp sends every browser tab over one TCP connection, so CUBIC's slow restart after idle can lower speed a lot. finalwisp enables BBR per connection when `tcp_bbr` is loaded. Polestar logs a warning when Rust Wisp starts if BBR is missing on Linux.
2. Put Nginx or Caddy in front with [`deploy/nginx.conf`](deploy/nginx.conf) or [`deploy/Caddyfile`](deploy/Caddyfile). For Nginx, also set `worker_processes auto;`, `worker_rlimit_nofile 1048576;`, `worker_connections 65535;`, and `multi_accept on;` in the main `nginx.conf`. Raise the Docker file descriptor limit with `--ulimit nofile=1048576:1048576`.
3. Rust Wisp is the default in Settings. Install finalwisp (the Docker image includes it); if the toggle is off in a saved profile, turn on **Settings → General → Use Rust Wisp**. finalwisp uses one worker per CPU (4 here), an automatic memory budget (half of host RAM, about 4 GB), and `--max-streams-per-conn 4096`. Keep those defaults unless you need a change.
4. Test the raw server port and the proxy separately. A native download on the VPS checks the 10 Gigabit port:

   ```sh
   curl -sS -o /dev/null --max-time 15 -w '%{speed_download}\n' 'https://speed.cloudflare.com/__down?bytes=200000000' | awk '{printf "%.1f Mbps\n", $1*8/1000000}'
   ```

   Then test in Polestar with a new tab. If the native test is fast but Polestar is slow, the limit is in the browser connection or CPU, not the port. Speedtest.net opens several connections, but they all share one Wisp WebSocket per browser tab, and Epoxy does TLS in browser WebAssembly. Libcurl is the default. Test both Libcurl and Epoxy, turn Rust Wisp off for comparison, close other tabs and heavy extensions, and check client CPU during the test. One browser tab will not reach 10 Gbps; the port is shared and the browser side adds work.
5. Watch the 4000 GB monthly allowance: at a steady 10 Gbps it lasts about 53 minutes. Over 30 days, 4000 GB averages about 12.3 Mbps, so the 10 Gigabit port is a peak rate, not a sustained allowance. Check the provider's fair-use and throttling rules if speed stays near 25 Mbps after tuning.

## Rust Wisp and proxy speed

Polestar uses the bundled wisp-js server for `/wisp/` as a fallback. [finalwisp](https://github.com/theogbob/finalwisp) is the default Rust Wisp server when it is installed. The Docker image downloads finalwisp v2.1.0 for Linux x86_64 during the build with `node scripts/fetch-finalwisp.mjs`. On macOS or ARM, build or download a Rust Wisp binary and point `RUST_WISP_BIN` at it.

finalwisp is the default setting. The server starts it at boot, and the browser uses `/wisp-rust/`; if finalwisp is not running yet, the browser asks the server to start it. If no binary is available, Polestar keeps wisp-js and the toggle turns off. The setting applies to the current browser profile; saved profiles keep their own value.

When finalwisp starts, Polestar runs it on `127.0.0.1` with `--preset none` (no rate limits), one worker per CPU, and finalwisp's auto-tuned speed defaults (BBR, zero-copy, UDP GRO/GSO). It also opens a Unix socket, and Node tunnels `/wisp-rust/` upgrades over that socket with 1 MiB socket buffers when finalwisp supports it. The wisp-js server raises its Wisp upload window (`wisp.options.send_buffer_size = 512`), and the HTTP server uses 1 MiB socket buffers with TCP keepalive. Scramjet, Ultraviolet, PowerMouse, and WebBlox use the selected Wisp backend. `GET /health` reports `wispBackend` as `"finalwisp"` while finalwisp is running, otherwise `"wisp-js"`, plus `rustWispAvailable` and `rustWispRunning`.

The Scramjet configuration uses Libcurl by default with a 500 active / 400 cached / 200 per-host connection pool in Libcurl. Epoxy stays selectable with a 64 KiB read buffer and Wisp v1. Scramjet tabs do not install `HttpCachePlugin`. Speed still depends on server CPU, the network port, the browser's WebAssembly TLS work, and how many TCP connections the hosting edge allows. One browser tab uses one Wisp WebSocket, so a single speed test can be limited by one TCP connection. On Linux hosts, load `tcp_bbr` and raise the TCP buffer limits for 10 Gbps links; finalwisp reads these kernel settings automatically. These settings do not guarantee a fixed speed.

Settings → Cloud adds **Cloud with Proxy** (off for new profiles), **Cloud stream quality** (Standard, High, Very-High, or Top; new profiles start on Top) and **Adaptive stream quality** (off for new profiles). With Cloud with Proxy off, Kyro Cloud plays directly: Polestar asks Kyro for a session (`/api/cloud/session`, `/api/cloud/game`, WebSocket `/api/cloud/signal/<uuid>`) and shows Kyro's own WebRTC stream in a video player, without loading the Ottaplay website through the proxy. With Cloud with Proxy on, the Ottaplay game page loads inside the Polestar proxy as before. Stream quality and adaptive quality apply only to Cloud with Proxy; direct play stays at Standard (grade 7). Higher grades use more cloud bandwidth and server resources. Ottaplay can refuse higher grades on new accounts, so the stream falls back to Standard when that happens. When adaptive quality is on, it lowers and raises the grade around the selected target.

The live bar shows a timer in the top-right corner with the time left in this game (`mm:ss`). In direct mode the timer adjusts from the `/api/cloud/ping` heartbeat while you play; in Cloud with Proxy it counts down the 20-minute session. The session end alert closes the game when time runs out.

Every new account also collects the daily check-ins on Ottaplay's gifts page (`/api/sign/week`, `/api/sign/signIn`) and claims any unlocked weekly rewards (`/api/actives/week`, `/api/actives/award`) before the game starts. Check-in failures never block the launch.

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
5. Runtime variables (optional): `KYRO_DATA_DIR=/data`, `PROXY` (outbound proxy for `malq` mail-provider requests), `OTTA_QUALITY` (stream grade: 6 Speed, 7 Standard, 8 High, 9 Very-High, 10 Top; the image sets `10` and falls back to Standard 7 if Ottaplay refuses a higher grade). The image sets `PORT=3012` and `HOST=0.0.0.0`.
6. Resources: Chromium, Tor, Bun and Node run in this container. Use at least 1 GB RAM, 1 vCPU and 2 GB RAM if two signups can run at once (each signup starts Chromium). Kyro allows 20 sessions and 2 account creations at once. Each launch uses a new account: by default the pool keeps ready accounts, and each account is used once and then discarded.
7. Persistent volume (optional): attach a volume at `/data` to keep `games-cache.json` between deployments. Without a writable volume, Kyro caches games in memory and falls back to `/tmp`.

Choosing the **InvisiProxy LTS** proxy engine adds no extra Northflank service: Polestar serves the bundled InvisiProxy LTS assets at `/invisiproxy/` and sends its Wisp traffic through `/invisiproxy/wisp/` on the same Polestar service. HTTP ports on Northflank support WebSockets, which Polestar needs for `/wisp/`, `/invisiproxy/wisp/`, and Kyro needs for `/otta/v1/signal/*`. Northflank ends HTTPS at its edge, and Kyro builds the signaling URL from `X-Forwarded-Proto` and the forwarded host. Kyro has no built-in sign-in, so a public Kyro port lets anyone who finds it start sessions; choose the private service if you do not want that. These steps prepare the services but do not create or publish them. Review Northflank's current compute plans, bandwidth limits and acceptable-use policy before deploying.

### Glitch

Glitch cannot host this app: [its project hosting ended July 8, 2025](https://blog.glitch.com/post/changes-are-coming-to-glitch/). Use one of the four options above instead; the old Glitch free-hosting table is no longer accurate.

## Proxy engine

Choose **Settings → General → Proxy engine**. The choice is saved in settings and applies to open and new HTTP(S) tabs.

- **Scramjet** (default) runs the bundled Scramjet controller. Extensions and Kyro Cloud use Scramjet tabs only.
- **Ultraviolet (UV)** runs the built-in Ultraviolet proxy over the same Wisp transport. Switching reloads open HTTP(S) tabs in the new engine; backend system pages stay open.
- **InvisiProxy LTS** runs inside normal Polestar tabs through the bundled InvisiProxy LTS assets in `public/invisiproxy/`. Polestar serves those assets at `/invisiproxy/` and routes `/invisiproxy/wisp/` WebSocket upgrades to the same Wisp server. Polestar's tab bar, address bar and back/reload controls drive each InvisiProxy tab. This mode needs no extra service or container on Northflank; the existing Polestar service is enough. These tabs work like normal HTTP(S) tabs and can be favorited. The bundled InvisiProxy LTS files come from the InvisiProxy LTS project and are licensed under AGPL-3.0 (see `public/invisiproxy/LICENSE`).
- **PowerMouse** runs inside normal Polestar tabs through the bundled [STomp](https://github.com/Fracital/powerMouse) controller (`@sysce/stomp`), served at `/stomp/`. It uses the selected Wisp transport (Libcurl or Epoxy). Spotify, Instagram, Qwant, Bing and Google searches always use PowerMouse. Polestar's tab bar, address bar and back/forward/reload controls drive each PowerMouse tab, and new-window links open in a new Polestar tab. If a site cannot load, the error page offers **Try again** and **Open with Ultraviolet**. Extensions run only in Scramjet tabs. STomp is licensed under GPL-3.0.

## Roblox (WebBlox)

Polestar runs Roblox in the browser with WebBlox, Roblox's WebAssembly web client. The host page is `/blox/` (`webblox/`), and the engine files are served from `vendor/webblox/engine/` (downloaded by `scripts/fetch-webblox.mjs`, or from `setup.rbxcdn.com` if missing). Native or desktop WebBlox builds cannot run in a browser or behind Scramjet.

Scramjet handles proxied pages. A Scramjet frame plugin catches `roblox.com` launch links (`roblox-player:`, `roblox://`, `/games/start`) and opens the internal Roblox tab, which loads `/blox/` directly with its own service worker (scope `/blox/`) and does not pass the 100 MB engine through Scramjet rewriting. Sign-in is custom and stays inside `/blox/`: use Quick sign in (show a code, approve it in Account Settings → Quick Login or scan the QR code on a device that is already signed in) or type a Roblox username and password. Quick sign in only works when the Polestar server and the approving device are on the same network. When Roblox asks for a security check or cannot match the network, use **Sign in on the Roblox page**: it opens the proxied Roblox login in a Polestar tab, and `/blox/` takes the new session from the Scramjet cookie jar. A pasted `.ROBLOSECURITY` cookie also works.

- **Cross-origin isolation:** `/blox/` sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so the engine can use `SharedArrayBuffer` and worker threads. Polestar sends the same headers, and the Scramjet service worker adds them to proxied documents. Service workers and isolation need HTTPS or localhost.
- **Requests:** the `/blox/` service worker sends requests to `*.roblox.com` and `*.rbxcdn.com` to the host page, which sends them over Epoxy and Wisp with the Roblox session attached. Engine flags come from the pinned `PinnedFlags.json`.
- **Game traffic:** the engine's WebTransport client is replaced by a WebSocket tunnel to `/wt-ws/`. The server opens the real QUIC/WebTransport session over UDP to Roblox's `qdmux.roblox.com` gateway. Game joins keep the engine's own `Roblox/Web` user agent, so Roblox picks a server behind the qdmux gateway and fills `joinScript.gameFqdn`; the fallback name uses the 32-hex token, 8-hex addresses and 4-hex port. The first hello datagram is capped at 1149 bytes. Error 279 means the game-server connection failed; try Reload or another game. The Wisp server also enables its UDP extension (`allow_udp_streams`) for Wisp v2 clients. The host firewall must allow outbound UDP.
- **Transports:** `/blox/` uses Epoxy over Wisp. Scramjet uses the selected Epoxy or Libcurl transport over Wisp.
- **Browser and host:** use a Chromium browser with enough RAM for the 100 MB+ WASM module and its workers. A clean Wisp server IP helps: Roblox rate-limits some datacenter IPs with HTTP 429, 403 or CAPTCHA pages.

## Epoxy and Libcurl

Choose **Settings → General → Proxy transport**. **Libcurl** is the default; **Epoxy** stays selectable. The application imports the selected engine directly into the Scramjet 2.1.0 controller; it does not pass `epoxy` as Libcurl's internal transport type. Libcurl uses its `wisp` backend with a 500 active / 400 cached / 200 per-host connection pool. Epoxy uses Wisp v1 (`wisp_v2: false`) and a 64 KiB read buffer, without requiring a UDP extension.

Changing transport validates the Wisp handshake before installing the new engine, then reloads existing frames so their old WebSockets cannot keep using the previous transport. Tabs remain open, but scroll position and unsaved page forms may reset during this explicit change. Ordinary tab switching does not reload pages. Failed startup can be retried from Settings instead of requiring a cleared browser profile.

## Ads

The Hilltop popunder script runs on the main Polestar page. A Scramjet plugin forwards trusted left clicks from proxied pages to the main page, where Polestar replays a mouse sequence for the popunder script. Its listener is passive and never cancels the click, so links and site scripts keep working. Only trusted left clicks are forwarded.

## Music

The Music view uses server-side routes under `/api/music/*` for Deezer, Audius, NetEase via Meting, lrc.red lyrics with LRCLIB as a backup, and the optional TIDAL catalog. Deezer tracks are matched to a full NetEase stream and never use the 30-second preview; if no full match exists, the track cannot play. Covers prefer Apple Music artwork matched through the iTunes catalog, then fall back to provider artwork through the server image proxy with alternate CDN and mirror URLs. TIDAL search results open on TIDAL because the catalog API does not provide audio streams. Artist pages use `/api/music/artist` for Deezer artist details and top songs, and the Music player bar appears only after a track is selected.

Optional TIDAL environment variables:

- `TIDAL_CLIENT_ID` — TIDAL developer app client ID.
- `TIDAL_CLIENT_SECRET` — TIDAL developer app client secret.
- `TIDAL_COUNTRY_CODE` — two-letter catalog country code. Defaults to `US`.

## Appearance and local features

The Open Sauce Sans SemiBold wordmark is an outlined SVG with a north star, so it doesn't depend on a client font download. Its font license is in `public/licenses/OpenSauceSans-OFL.txt`. Geist and Lucide remain the interface font and icon set.

Appearance includes Aurora (unchanged default), Midnight, Ember, Frost, **Dark · Black**, and **Light · White**, plus glass effects and reduced motion. Cancel restores the saved theme after preview. Bookmarks, editable pinned shortcuts, recent pages, split view, and fullscreen are available; extensions and downloads remain removed. Search suggestions use local recent history. Favicons are fetched through the server from Google's fixed-host favicon service.

## Main files

```text
Dockerfile / .dockerignore    Portable container build
render.yaml                  Render Blueprint
fly.toml                     Fly deployment template
server.js                    Express assets, health/config, Kyro proxy, Wisp upgrade
rust-wisp.js                 Optional finalwisp (Rust Wisp) runner and /wisp-rust/ tunnel
vpn.js                       VPN profiles, per-VPN finalwisp processes and exit IP check
scripts/fetch-finalwisp.mjs  Downloads finalwisp for Linux x86_64 into bin/finalwisp
deploy/vpn/                  Example wireproxy and VPN profile configs
deploy/nginx.conf            Nginx example: /wisp/ straight to finalwisp, rest to Node
deploy/Caddyfile             Caddy example: HTTPS, Wisp, Scramjet and cloud streams to Node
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

