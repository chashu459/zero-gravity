# Multiplayer server only (client can be hosted separately, e.g. Vercel).
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY server ./server
COPY src ./src
COPY tsconfig.server.json ./
RUN npm run build:server && npm prune --omit=dev
ENV PORT=8787
EXPOSE 8787
CMD ["node", "server/server.mjs"]
