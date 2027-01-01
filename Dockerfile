# The website as one container. It only speaks plain HTTP, so put something in front of it that
# encrypts: see deploy/compose.yml, or use a host that does so by itself. docs/WEBSITE.md has the details.

FROM node:24-slim AS build
WORKDIR /kuro
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build:web

FROM node:24-slim
ENV NODE_ENV=production KURO_HOST=0.0.0.0 KURO_PORT=8420 KURO_DATA_DIR=/data
WORKDIR /kuro
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /kuro/dist ./dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8420
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.KURO_PORT + '/healthz').then((answer) => process.exit(answer.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/server/index.js"]