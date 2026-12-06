# Multi-stage Dockerfile (Node 24 for built-in node:sqlite) — Ready for Railway
FROM node:24-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

COPY . .
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY server ./server
COPY public ./public

# Persistent volume mount target (/app/data holds SQLite DB & uploaded custom logos)
RUN mkdir -p /app/data/uploads

EXPOSE 3000
CMD ["node", "server/index.js"]
