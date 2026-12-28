# syntax=docker/dockerfile:1
# Kyro Cloud server: Ottaplay catalog, account signup via Tor and temporary mail,
# game sessions and WebRTC signaling. Runs Tor, malq and the Kyro Node server in
# one container. Built for Northflank (HTTP port 3012, health /otta/v1/health).

FROM oven/bun:1 AS bun

FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3012 \
    OTTA_MAIL_HOST=http://127.0.0.1:4400 \
    OTTA_TOR_SOCKS=socks5://127.0.0.1:9050 \
    OTTA_TOR_SOCKS_CURL=127.0.0.1:9050 \
    OTTA_TOR_CONTROL_PORT=9051 \
    OTTA_TOR_COOKIE=/var/lib/kyro-tor/control_auth_cookie \
    OTTA_QUALITY=10 \
    OTTA_ACCOUNT_POOL=1 \
    KYRO_DATA_DIR=/data \
    PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright

# tor rotates the signup exit IP, curl checks the exit, git/unzip fetch malq.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tor curl ca-certificates git unzip \
 && rm -rf /var/lib/apt/lists/*

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -sf /usr/local/bin/bun /usr/local/bin/bunx

WORKDIR /opt/kyro

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Playwright Chromium and its system libraries (used for Ottaplay account signup).
RUN ./node_modules/.bin/playwright-core install chromium \
 && ./node_modules/.bin/playwright-core install-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm

# Temporary mail API: malq at the pinned commit with the Kyro patch.
ARG MALQ_COMMIT=20f36cbd30678fdf93d9812a3c447eb776e56faa
COPY malq.patch ./
RUN git init -q malq \
 && git -C malq remote add origin https://github.com/VillainsRule/malq.git \
 && git -C malq fetch -q --depth 1 origin "$MALQ_COMMIT" \
 && git -C malq checkout -q FETCH_HEAD \
 && git -C malq apply /opt/kyro/malq.patch \
 && rm -rf malq/.git \
 && cd malq \
 && bun install --production

COPY launcher.html launcher.css launcher.js cloud.html stratus.js account-queue.js server.js entrypoint.sh torrc ./
RUN chmod +x /opt/kyro/entrypoint.sh \
 && mkdir -p /var/lib/kyro-tor /data \
 && chown -R node:node /opt/kyro /var/lib/kyro-tor /data \
 && chmod 700 /var/lib/kyro-tor

USER node
EXPOSE 3012

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3012) + '/otta/v1/health').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["/opt/kyro/entrypoint.sh"]
