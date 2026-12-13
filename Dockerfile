# Multi-stage production Dockerfile for SHA-VERSE Bookshelf
FROM node:22-bookworm-slim AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner

ENV DEBIAN_FRONTEND=noninteractive
WORKDIR /app

# Install native book optimization toolchains:
# - ghostscript: 150 DPI bicubic /ebook PDF image downsampling & font subsetting
# - qpdf: Fast Web View linearization (--linearize) & stream validation
# - poppler-utils: fast PDF inspection utilities
# - python3 + python3-pil: Pillow fallback image optimizer alongside libvips/Sharp
# - p7zip-full: safe CBZ/CBR archive handling
# - tini: proper PID 1 signal handling
RUN apt-get update && apt-get install -y --no-install-recommends \
    ghostscript \
    qpdf \
    poppler-utils \
    python3 \
    python3-pil \
    libvips42 \
    p7zip-full \
    ca-certificates \
    tini \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
  && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/public ./public
COPY --from=builder /app/server.ts ./server.ts

ENV NODE_ENV=production
ENV PORT=3000
ENV BOOK_OPT_CONCURRENCY=2

EXPOSE 3000

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npm", "run", "start"]
