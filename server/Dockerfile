# Smart-PoS sync service: Node's built-in SQLite; the Anthropic SDK for the optional AI helper.
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY sync-store.mjs orders-store.mjs ai.mjs server.mjs ./
ENV NODE_NO_WARNINGS=1 DATA_DIR=/data PORT=8787
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/health >/dev/null || exit 1
CMD ["node", "server.mjs"]
