# The dashboard and the agent for one company. See docs/HOSTING.md.

FROM node:22.24.0-slim AS pages
WORKDIR /scrip
COPY . .
RUN npm ci -w web --include-workspace-root && npm run build -w web

FROM node:22.24.0-slim
WORKDIR /scrip
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 SCRIP_DB=/data/scrip.db
COPY . .
RUN npm ci --omit=dev -w web -w agent && npm cache clean --force
COPY --from=pages /scrip/web/dist web/dist
EXPOSE 8080
CMD ["node", "web/server/start.ts"]
