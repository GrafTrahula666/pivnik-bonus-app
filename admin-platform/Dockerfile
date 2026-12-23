# Build context is the repository root (Railway: root directory "/", Dockerfile path admin-platform/Dockerfile),
# because the cash report reuses the app's read-only POS model from pos/ instead of a second money calculation.
FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json platform-core.js qr-resolver.js spaceverse-runtime-manifest.js spaceverse-runtime-manifest.d.ts customer-wallet-repository.d.ts customer-directory-repository.d.ts ./
# Include every root declaration used by the Admin server's shared JS imports.
# Missing crm-manual-contact-create.d.ts breaks final tsc -p tsconfig.server.json.
COPY *.js *.d.ts package-lock.json ./
# Imported by achievements.js and pivnik-visits.js during runtime release verification.
COPY assets/pivnik-winter/visit-rewards.js ./assets/pivnik-winter/
# Fail early if the shared CRM declaration is missing from the production image.
RUN test -s /app/crm-manual-contact-create.d.ts
COPY scripts/spaceverse-runtime-container-entrypoint.mjs ./scripts/
COPY pos ./pos
# Synthetic Admin integration tests exercise the real native proxy handler.
COPY routes ./routes
# pivnik-visits.js imports this file when verifying the runtime release.
COPY assets/pivnik-winter/visit-rewards.js ./assets/pivnik-winter/
# winter-reward.js replays the chapter with the same simulation as the client.
COPY minigames/pivnik-winter/bindings.mjs minigames/pivnik-winter/fight.mjs \
     minigames/pivnik-winter/heroes.mjs minigames/pivnik-winter/mounts.mjs \
     minigames/pivnik-winter/rules.mjs minigames/pivnik-winter/street.mjs ./minigames/pivnik-winter/
# The cash report test builds the POS tables from the app's own migrations.
COPY migrations ./migrations

WORKDIR /app/admin-platform
COPY admin-platform/package.json admin-platform/package-lock.json ./
RUN npm ci

COPY admin-platform/ ./

# Keep build-time tests within small builder CPU quotas; not a runtime setting.
ARG VITEST_MAX_WORKERS=1
# Builder CPU contention can exceed Vitest's 5s per-test default without a failing assertion.
ARG VITEST_TEST_TIMEOUT_MS=30000
RUN npm run typecheck \
  && npm run lint \
  && npm test -- --maxWorkers="${VITEST_MAX_WORKERS}" --testTimeout="${VITEST_TEST_TIMEOUT_MS}" \
  && npm run test:security -- --maxWorkers="${VITEST_MAX_WORKERS}" --testTimeout="${VITEST_TEST_TIMEOUT_MS}" \
  && npm run build

ENV NODE_ENV=production
CMD ["npm", "start"]
