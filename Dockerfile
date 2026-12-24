FROM oven/bun:1 AS bun

FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 YT_DLP_PATH=/usr/local/bin/yt-dlp YTM_BASE=https://music.youtube.com
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp \
  && chmod +x /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY x8rr-music/package.json x8rr-music/bun.lock ./x8rr-music/
RUN cd x8rr-music && bun install --production --frozen-lockfile && bun pm cache rm
COPY --chown=node:node server.js kyro-catalog.js kyro-proxy.js ./
COPY --chown=node:node public ./public
COPY --chown=node:node x8rr-music ./x8rr-music
RUN chown -R node:node /app/x8rr-music
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["sh", "-c", "(cd /app/x8rr-music && exec bun index.ts) & exec node server.js"]
