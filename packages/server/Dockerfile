FROM oven/bun:1 AS base
WORKDIR /app

# Install dependencies (cached layer)
COPY package.json bun.lock* ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/game-lol/package.json packages/game-lol/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
COPY packages/worker/package.json packages/worker/
RUN bun install --frozen-lockfile --production

# Copy source
COPY packages/core/src packages/core/src
COPY packages/db/src packages/db/src
COPY packages/db/drizzle packages/db/drizzle
COPY packages/game-lol/src packages/game-lol/src
COPY packages/server/src packages/server/src

EXPOSE 3001
CMD ["sh", "-c", "bun packages/db/src/migrate.ts && bun packages/server/src/index.ts"]
