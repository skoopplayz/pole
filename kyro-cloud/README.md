# Kyro Cloud service

Kyro Cloud is the Ottaplay cloud gaming backend used by Polestar's Cloud page. It is a Node.js server with a browser launcher. For each launch it creates a new Ottaplay account, claims a game slot, runs a 20-minute session, relays WebRTC signaling and cleans up old sessions.

The server code and launcher come from [algebra2day/Kyro-Cloud](https://github.com/algebra2day/Kyro-Cloud/tree/main/kyro-cloud). That repository has no detected license; review its terms before you deploy it.

## What runs in the container

- `tor` — SOCKS proxy on `127.0.0.1:9050` and cookie-authenticated control port `127.0.0.1:9051`. Used only for Ottaplay account signup so each account gets a fresh exit IP.
- `malq` — temporary mail API on `127.0.0.1:4400` (`VillainsRule/malq` at the pinned commit, with `malq.patch`). Supplies the email address and verification code for signup. It is cloned at image build time, not stored in this repository.
- `server.js` — Kyro Node server on `0.0.0.0:3012` (or `PORT`). Serves the API, the launcher under `/kyro/` and the WebRTC signaling WebSocket at `/otta/v1/signal/:id`.
- Playwright Chromium — used headlessly through the Tor SOCKS proxy to complete the Ottaplay signup flow.
- `entrypoint.sh` — starts Tor, `malq` and the Kyro server, restarts each of them if it exits, and forwards `SIGTERM`.

## API endpoints

| Endpoint | Description |
| --- | --- |
| `GET /otta/v1/health` (and `/health`) | Health check |
| `GET /otta/v1/games` | Ottaplay game catalog |
| `POST /otta/v1/createSession` | Create an account and start a launch (NDJSON progress stream) |
| `POST /otta/v1/startGame` | Open the session and return ICE servers and the signaling WebSocket URL |
| `POST /otta/v1/setQuality` | Change stream quality (falls back to Standard if Ottaplay refuses a higher grade) |
| `POST /otta/v1/pingSession` | Keep the session alive and read the remaining time |
| `POST /otta/v1/quitSession` | End a session |
| `WS /otta/v1/signal/:id` | WebRTC signaling relay |
| `GET /kyro/launcher.html` | Kyro launcher page (also `launcher.css`, `launcher.js`) |

## Alternative launcher: cloud.html (accounts made through Tor)

`cloud.html` is a self-contained Ottaplay launcher, built on the [stratus-api](https://github.com/x8rr/stratus-api) pattern. `stratus.js` holds the account pool. `server.js` serves it at `/cloud.html` and `/api/cloud/*` (the same paths are proxied by Polestar when `KYRO_INTERNAL_URL` is set).

- Kyro sessions ask Ottaplay for the grade in `OTTA_QUALITY` (default `10`, Top). A higher grade that Ottaplay refuses, for example on a new account, falls back to Standard (`7`), then Speed (`6`).
- The account pool is on by default. It makes accounts ahead of time through Tor (one new exit IP per account) and keeps them for up to 45 minutes, at `OTTA_POOL_SPACING_MS` (default 3 minutes between accounts) up to `OTTA_POOL_TARGET` (default 10) ready accounts. `OTTA_ACCOUNTS_PER_HOUR` (default 20) caps how many accounts are made per hour. Launches take a ready account from the pool at once. A pooled account is used once and removed; it is never returned to the pool. Unused accounts older than 45 minutes are dropped. The Tor account queue is always on; `OTTA_ACCOUNT_QUEUE_MAX` limits waiting requests.
- Set `OTTA_ACCOUNT_POOL=0` to turn the pool off. Then no accounts are made ahead of time, and every launch makes a new account through Tor when the game starts.
- With the pool on, picking a game reserves one ready account right away. If the pool is empty, the account is made then, inside the same hourly allowance.
- Polestar's Cloud loader asks `POST /api/cloud/account` for one account before it signs in and starts the game. With the pool on, that request gets a ready pooled account at once and the pool refills in the background; if the pool is empty, it waits in the Tor queue as before. The loader asks the backend to start the pool when the Cloud page opens (`POST /api/cloud/pool/start` and `/api/cloud/pool/want`). Ottaplay binds `as_user_token` to the device `sn` sent with each request. The web page computes `sn` as `md5(navigator.platform + navigator.userAgent + JY-HASH)` when the `JY-HASH` cookie exists. Polestar writes a fresh `JY-HASH` cookie into its proxy cookie jar, sends the browser platform, user agent and `JY-HASH` to `POST /api/cloud/login`, and Kyro signs in through Tor with that exact `sn`. Polestar then writes the returned `session: { token, tokenRaw, sn }` token into the Ottaplay `as_user_token` cookie and loads the page, so the browser sn matches the token without posting the login form over the VPS or VPN IP. If login fails, times out or Ottaplay rejects the session, Polestar shows the exact HTTP or Ottaplay status and message from `/users/account`.
- All accounts are made through one Tor queue. Up to `MAX_ACCOUNT_CREATIONS` (2) are made at the same time; more requests wait, oldest first. `POST /api/cloud/account` sends `X-Queue-Ticket` in its headers at once and the loader checks `GET /api/cloud/account/queue?ticket=...` to show its place in line. A request that leaves while waiting gives up its place. The queue holds up to `OTTA_ACCOUNT_QUEUE_MAX` (default 20) waiting requests.
- The game is launched with its Ottaplay game id and game key (`/pages/gameDetail` gives the key, cached in `games-cache.json`). The game slot on Ottaplay is still requested and claimed in the same way as the Kyro launcher.
- A session lasts up to 20 minutes. The server and the page both count down, check the remaining time with Ottaplay, stop the game (`/jyapi/stopGame`), close the sockets and delete the session when time runs out or the player leaves. A reserved session that never enters its stream is released after 3 minutes.
- Polestar's default Cloud player is direct: it uses `/api/cloud/session`, `/api/cloud/game`, `/api/cloud/ping`, `/api/cloud/quit` and WebSocket `/api/cloud/signal/<uuid>` with a native WebRTC `<video>` player and no Ottaplay website in the proxy. Polestar's **Cloud with Proxy** setting uses the proxy mode instead. `cloud.html` stays as a standalone launcher for the same API.
- Accounts collect the daily check-ins from Ottaplay's gifts page. After signup, sign-in, or taking a pooled account, Kyro calls `/api/sign/week` and `/api/sign/signIn` for the daily check-in, then `/api/actives/week` and `/api/actives/award` for each unlocked weekly reward. This runs before the game starts; failures are logged and never block the launch.
- If the page is reloaded during a launch, the reserved session is joined again from the same browser (`clientId`); a running game can be opened in another window through `join_url` (`OTTA_PUBLIC_URL`).

| Endpoint | Description |
| --- | --- |
| `GET /cloud.html` | Account pool launcher page |
| `GET /api/cloud/health` | Service and pool status |
| `POST /api/cloud/account` | Queue one new account through Tor and return its login details and signup session token |
| `POST /api/cloud/login` | Sign in a saved account through Tor with the browser's `sn` (from `jyHash`, `platform` and `userAgent`) and return its Ottaplay session token |
| `GET /api/cloud/account/queue?ticket=...` | Queue place for a waiting request, or the whole queue status |
| `GET /api/cloud/games` | Ottaplay game catalog, with game ids and keys |
| `GET /api/cloud/pool?clientId=...` | Pool status and the sessions held for this browser |
| `POST /api/cloud/pool/start` | Start making pool accounts |
| `POST /api/cloud/session` | Reserve an account and start a game (NDJSON progress stream) |
| `POST /api/cloud/game` | Open the stream: ICE servers and signaling WebSocket URL |
| `POST /api/cloud/ping` | Heartbeat and time left (404 with `code: out_of_time` when the 20 minutes are over) |
| `POST /api/cloud/release` | Give back a reserved session that never entered |
| `POST /api/cloud/quit` | End a session now |
| `WS /api/cloud/signal/:id` | WebRTC signaling relay |

Open `http://127.0.0.1:3012/cloud.html` after `node kyro-cloud/server.js`, or `http://127.0.0.1:8080/cloud.html` from Polestar. You can also open `kyro-cloud/cloud.html` as a file; it finds the local cloud server on `http://127.0.0.1:3012`.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `OTTA_PORT` / `KYRO_PORT` | `3012` | Listen port |
| `HOST` / `OTTA_HOST` / `KYRO_HOST` | `127.0.0.1` (`0.0.0.0` in the image) | Listen address |
| `OTTA_MAIL_HOST` | `http://127.0.0.1:4400` | `malq` temporary mail API |
| `OTTA_CHROME` | Playwright Chromium | Chromium executable path |
| `OTTA_QUALITY` | `10` in the image (`7` if unset) | Stream grade for new sessions: `6` Speed, `7` Standard, `8` High, `9` Very-High, `10` Top. Invalid values use `7`. If Ottaplay refuses a higher grade, the session falls back to Standard `7`. |
| `OTTA_POOL_TARGET` | `10` | Accounts to keep ready in the pool for launches |
| `OTTA_ACCOUNTS_PER_HOUR` | `20` | Maximum accounts the pool makes per hour |
| `OTTA_ACCOUNT_QUEUE_MAX` | `20` | Maximum requests waiting in the Tor account queue |
| `OTTA_POOL_SPACING_MS` | `3600000 / OTTA_ACCOUNTS_PER_HOUR` | Time between two pool accounts |
| `OTTA_POOL_MAX_AGE_MS` | `2700000` | Age at which an unused pooled account is dropped |
| `OTTA_ACCOUNT_POOL` | `1` | `0` turns the ready-account pool off |
| `OTTA_PUBLIC_URL` | `http://HOST:PORT` | Public origin for "Open game in another window" links |
| `OTTA_TOR_SOCKS` | `socks5://127.0.0.1:9050` | Tor SOCKS proxy for signup |
| `OTTA_TOR_SOCKS_CURL` | `127.0.0.1:9050` | Tor SOCKS proxy for `curl` exit checks |
| `OTTA_TOR_CONTROL_PORT` | `9051` | Tor control port |
| `OTTA_TOR_COOKIE` | `/var/lib/tor/otta_control_auth_cookie` (the image sets `/var/lib/kyro-tor/control_auth_cookie`) | Tor control cookie file |
| `KYRO_DATA_DIR` | `/data` in the image, server folder otherwise | Directory for `games-cache.json` |
| `KYRO_CACHE_FILE` | `$KYRO_DATA_DIR/games-cache.json` | Exact cache file path |
| `PROXY` | unset | Optional outbound proxy for `malq` mail-provider requests |

`OTTA_*` takes precedence over `KYRO_*`, which takes precedence over `PORT` and `HOST`.

## Run with Docker

```sh
cd kyro-cloud
docker build -t kyro-cloud .
docker run --rm -p 3012:3012 kyro-cloud
```

Open `http://127.0.0.1:3012/kyro/launcher.html` and check `http://127.0.0.1:3012/otta/v1/health`.

## Deploy on Northflank

See [Northflank](../README.md#northflank) in the main README. Short version:

- Build type: Dockerfile, Dockerfile path `/kyro-cloud/Dockerfile`, build context `/kyro-cloud`.
- Port: `3012`, HTTP. Keep it project-internal and set `KYRO_INTERNAL_URL=http://kyro:3012` on Polestar so all launcher traffic runs through the Polestar proxy. A public port with `KYRO_CLOUD_URL` is optional.
- Health check: HTTP `GET /otta/v1/health` on port `3012`.
- Use at least 1 GB RAM and 1 vCPU. Use 2 GB RAM when two signups can run at once, because each signup starts Chromium.
- Optional volume at `/data` to keep the game cache between deployments.

Notes:

- The first start can take 20–90 seconds for Tor to bootstrap and `malq` to load mail providers. The health endpoint answers as soon as the Node server starts. Account signup waits up to 90 seconds for a working Tor exit and up to 60 seconds for `malq` while they become ready.
- The server has no built-in sign-in. A public port lets anyone who finds it start sessions.
- Tor is used for signup only. Game streams use WebRTC directly between the browser and Ottaplay's game servers, so the browser must be able to reach WebRTC media endpoints.
- The launcher accepts `?game=<id>` (or an exact game name) and starts that game after the catalog loads. Polestar's Cloud page embeds the launcher in a full-screen frame and uses this link. In a frame, the launcher posts progress messages (`status`, `live`, `error`, `ended`, `closed`) to the parent window and accepts a `quit` message.
- Most files are mirrored from Kyro-Cloud without changes: `launcher.html`, `launcher.css`, `malq.patch`, `install.sh`, `setup-tor.sh`, `setup-mail.sh` and `Caddyfile`. The setup scripts are for Ubuntu/Debian VPS installs and are not used by the container.
- Container changes on top of upstream: `PORT`/`HOST` support, `KYRO_DATA_DIR` cache path, proxy header handling for the signaling URL, a `/health` alias, graceful shutdown timeout, startup waits for Tor and `malq`, Chromium `--disable-gpu`, a longer mail code wait, a server restart loop in `entrypoint.sh`, the launcher `?game=` auto-start, frame-embedding headers (`Cross-Origin-Embedder-Policy: credentialless` and `Cross-Origin-Resource-Policy: cross-origin`) on `/kyro/launcher.html`, signup fallback login through Tor, blocking of signup bot-check widgets, popup text in mail-wait errors, status 100 handling for `playGame`, and a 7-day fallback to the cached game list.
