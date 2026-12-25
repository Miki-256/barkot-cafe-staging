#!/bin/sh
# BARKOT CAFE Local Cafe Hub - container entrypoint (shared by the app and sync services).
# 1. Waits for the local Postgres.
# 2. If the database is brand new (no "items" table), applies scripts/schema.sql.
# 3. If HUB_SEED_ON_EMPTY=1 and the menu is still empty, loads scripts/render-staging-seed.sql once
#    (menu, photos paths, tables and the staging test PINs) so the hub works before the first cloud pull.
# 4. Runs the container command (node server.js, or node local-hub/sync-daemon.js).
set -e
node /app/local-hub/hub-bootstrap.js
exec "$@"
