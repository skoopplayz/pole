FROM node:22-trixie-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node *.js *.mjs ./
COPY --chown=node:node lib ./lib
COPY --chown=node:node webblox ./webblox
COPY --chown=node:node scripts ./scripts
# Roblox engine files (WebClient.wasm and its content) come from Roblox's CDN. The
# download is gitignored, so fetch it at build time. A failed download does not stop
# the image; the server then falls back to the CDN.
RUN node scripts/fetch-webblox.mjs || echo "webblox engine download failed; Roblox will load from the CDN"
# finalwisp is a fast Rust Wisp server for Scramjet. The download is skipped
# on non-x86_64 builds; Polestar then keeps using the bundled wisp-js server.
RUN node scripts/fetch-finalwisp.mjs || echo "finalwisp download failed; Wisp will use wisp-js"
COPY --chown=node:node public ./public
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "server.js"]
