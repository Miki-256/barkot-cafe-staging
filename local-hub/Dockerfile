# BARKOT CAFE - Local Cafe Hub image (Phase 2 offline kit).
# Build context is the app root (/workspace/barkot-cafe/app), see docker-compose.yml:
#   docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub up -d --build
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

WORKDIR /app

# Production dependencies only (pg, qrcode), cached separately from source changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Application source. Secrets, git history, local node_modules and credential files are
# excluded by local-hub/Dockerfile.dockerignore (BuildKit picks it up automatically).
COPY . .

# Make sure the hub files are present even if a root .dockerignore is added later.
COPY local-hub ./local-hub
RUN chmod +x local-hub/entrypoint.sh && chown -R node:node /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Entrypoint prepares a fresh local database (schema, optional one-time menu seed), then runs the command.
ENTRYPOINT ["/app/local-hub/entrypoint.sh"]
CMD ["node", "server.js"]
