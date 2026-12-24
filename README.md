# Polestar

## Music

Music lives in the sidebar: open the **Music** button or enter `polestar://music`. The app uses the [x8rr/music](https://github.com/x8rr/music) backend bundled in [`x8rr-music/`](x8rr-music/README.md) through the same-origin `/api/music/*` proxy. It has a Polestar-styled sidebar and search bar, a Spotify-like layout with Home, Search, Liked songs and album/artist pages, and a player bar. Playback uses one shared audio element in the Polestar shell, so music keeps playing while you switch tabs. A sidebar widget in the Favorites area shows the album cover, song name, previous, play/pause and next buttons.

Tidal search, albums, artists and artwork work with no extra configuration. Playing audio needs [Bun](https://bun.sh), [yt-dlp](https://github.com/yt-dlp/yt-dlp) and `YTM_BASE` for the music backend:

```sh
cd x8rr-music
bun install
cp .env.example .env   # set YTM_BASE=https://music.youtube.com
cd ..
npm run music          # serves http://127.0.0.1:2010
```

Start Polestar in a second terminal with `npm start`. Set `MUSIC_URL` to point Polestar at a music service on another host or port. The Docker image installs Bun and yt-dlp, starts both processes and defaults `YTM_BASE` to `https://music.youtube.com`; override `YTM_BASE` or `YT_DLP_PATH` in the deployment environment when needed.

## First-run setup and data controls

The first launch shows a setup window to pick the search engine and appearance. Settings keeps both choices editable later, and **Clear all data** resets them.

Settings → Privacy adds **Always open in about:blank** (new tabs and startup open an empty page instead of the start page), **Clear cache** (deletes stored site files and keeps settings) and **Clear all data** (removes settings, favorites, tabs, recent pages, cache, IndexedDB and the service worker, then reloads). System pages (`polestar://...` and `about:blank`) cannot be favorited. Extension setup and welcome pages never open in a tab. Text, icons and buttons adapt to every theme, including Light · White.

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

Open Settings → General → Extension catalog to install the official Chromium release of [uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home/releases), the MV3 build from the uBlock Origin team. Classic uBlock Origin uses Manifest V2 background pages, which Sapphire does not run, so the catalog uses uBlock Origin Lite. Extensions run through Sapphire, not native Chrome; compatibility varies. Reload open sites after installation. Restart the server after updating dependencies or routes.

Drag the sidebar's right edge to resize; click the edge to collapse or expand. Drag a tab near the collapsed edge to expand it. Tabler icons are served locally from the installed package.

## Sapphire extensions

More → Extensions opens the catalog. Enable, disable, or remove installed extensions there. Extensions may access visited sites; only install ones you trust.

The browser bundle `public/sapphire.js` is checked in for production Docker builds. After changing Sapphire or its entry point, run `npx esbuild sapphire-entry.ts --bundle --format=esm --platform=browser --outfile=public/sapphire.js --minify`. Sapphire requires the pinned Scramjet controller version in `package.json`. Restart the server after dependency changes and reload Polestar. Permission requests are denied by default; extensions requiring additional permissions or unsupported browser UI may not work.

## Bare compatibility

Set a strong `BARE_TOKEN` environment variable to enable the separate TOMP Bare endpoint at `/bare/`. Bare HTTP and WebSocket requests must include `Authorization: Bearer <token>`. It is disabled by default. Use a trusted server-side client; never embed the token in public JavaScript. Scramjet's Libcurl and Epoxy transports continue to use Wisp, not Bare.

The Chrome Web Store link opens the catalog in Polestar. A web page cannot install or execute Chrome extensions; supporting extension APIs requires a separate browser runtime. [Chemical](https://github.com/chemicaljs/chemical) is a separate Svelte proxy application, not a Chrome extension runtime.

A vertical-tab browser shell using Scramjet 2, selectable Epoxy/Libcurl transports, and a bundled Wisp WebSocket server. Requires a long-running Node server or Docker container, not static hosting or short-lived serverless functions.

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
| `MUSIC_URL` | `http://127.0.0.1:2010` | Origin of the x8rr/music backend that Polestar proxies under `/api/music/*`. |

With no `WISP_URL`, browsers use the current deployment's `/wisp/`, automatically choosing `wss://` on HTTPS and `ws://` on localhost. No hard-coded third-party demo server is required. Existing saved settings are preserved: choose **Settings → General → Use this host’s Wisp → Save changes** to migrate an older profile. A custom endpoint must actually implement Wisp, allow your origin, and accept TCP streams. Use its exact path; trailing slashes are normalized. Both transports require an endpoint without query parameters or embedded credentials.

`GET /health` is a process health check, not proof an external Wisp server or destination website is reachable. `GET /api/config` provides only the public default endpoint. Both transports and their WASM assets are served locally under `/epoxy/` and `/libcurl/`.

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

HTTP ports on Northflank support WebSockets, which Polestar needs for `/wisp/` and Kyro needs for `/otta/v1/signal/*`. Northflank ends HTTPS at its edge, and Kyro builds the signaling URL from `X-Forwarded-Proto` and the forwarded host. Kyro has no built-in sign-in, so a public Kyro port lets anyone who finds it start sessions; choose the private service if you do not want that. These steps prepare the services but do not create or publish them. Review Northflank's current compute plans, bandwidth limits and acceptable-use policy before deploying.

### Glitch

Glitch cannot host this app: [its project hosting ended July 8, 2025](https://blog.glitch.com/post/changes-are-coming-to-glitch/). Use one of the four options above instead; the old Glitch free-hosting table is no longer accurate.

## Epoxy and Libcurl

Choose **Settings → General → Proxy transport**. The application imports the selected engine directly into the Scramjet 2 controller; it does not pass `epoxy` as Libcurl's internal transport type. Libcurl explicitly uses its `wisp` backend. Epoxy uses Wisp v1 mode for compatibility with both v1 and v2 endpoints, without requiring a UDP extension.

Changing transport validates the Wisp handshake before installing the new engine, then reloads existing frames so their old WebSockets cannot keep using the previous transport. Tabs remain open, but scroll position and unsaved page forms may reset during this explicit change. Ordinary tab switching does not reload pages. Failed startup can be retried from Settings instead of requiring a cleared browser profile.

Troubleshooting:

- **Module import/MIME/404 errors:** restart the Node service after `npm ci`; verify `/epoxy/index.mjs` and `/libcurl/index.mjs` return JavaScript, not an HTML fallback.
- **Wisp timeout:** verify the exact path, wake the host if sleeping, and click Retry connection. The status badge confirms a Wisp handshake and initialized Scramjet, not that every remote site works.
- **Mixed content:** an HTTPS app must use `wss://`, never `ws://`.
- **SSL connect error / Libcurl code 35:** the destination TLS connection failed. Try the other transport and your own Wisp endpoint. This is not fixed by disabling TLS verification; Polestar does not do so. Some destinations block proxy/datacenter traffic.
- **Scramjet rewriting error:** this project pins an alpha Scramjet build. Site-specific rewriting bugs can still occur independently of a healthy transport.

Before exposing an instance publicly, add an authentication/access-control layer that covers **both HTTP and WebSocket upgrades**, plus suitable rate limits. The bundled Wisp server blocks loopback/private destinations by default but is not a complete security boundary or multi-user service. Do not deploy it on a network containing sensitive services without proper network isolation. Hosting compatibility is not a promise that a provider permits public proxies.

## Appearance and local features

The Open Sauce Sans SemiBold wordmark is an outlined SVG with a north star, so it doesn't depend on a client font download. Its font license is in `public/licenses/OpenSauceSans-OFL.txt`. Geist and Lucide remain the interface font and icon set.

Appearance includes Aurora (unchanged default), Midnight, Ember, Frost, **Dark · Black**, and **Light · White**, plus glass effects and reduced motion. Cancel restores the saved theme after preview. Bookmarks, editable pinned shortcuts, recent pages, split view, and fullscreen are available; extensions and downloads remain removed. Search suggestions use local recent history. Favicons are fetched through the server from Google's fixed-host favicon service.

## Main files

```text
Dockerfile / .dockerignore    Portable container build
render.yaml                  Render Blueprint
fly.toml                     Fly deployment template
server.js                    Express assets, health/config, Kyro proxy, Wisp upgrade
kyro-catalog.js              Ottaplay and private Kyro catalog helpers
kyro-proxy.js                Private Kyro HTTP and WebSocket proxy
kyro-cloud/                  Full Kyro Cloud backend (server, launcher, Tor, malq)
kyro-cloud/Dockerfile        Kyro container image for Northflank/Docker
kyro-cloud/entrypoint.sh     Starts Tor, malq and the Kyro server
kyro-cloud/server.js         Kyro API, account signup, sessions, signaling
public/index.html            Browser shell and settings
public/app.js                Tabs and application state
public/music.js              Music app page
public/music-player.js       Shared audio player for the Music page and sidebar widget
public/transport.js          Engine factory, URL validation, Wisp probe
x8rr-music/                  Bundled x8rr/music backend (search, artwork, audio streams)
public/sw.js                 Scramjet service worker
public/style.css             Base styles
public/finish.css            UI polish and optional monochrome themes
public/polestar-logo.svg      Self-contained outlined wordmark
public/licenses/             Font license
```

