# Barkot Cafe — Local Cafe Hub Setup Guide (Phase 2: full offline operation)

This kit runs the **whole Barkot Cafe system inside the cafe**, on the shop's own Wi-Fi.
Waiter phones, the cashier tablet, and the kitchen and bar screens keep working **even when the internet is down for hours**.
Whenever internet is available, a small background service (**sync**) copies closed sales, shifts, cash movements,
stock movements and audit logs up to the cloud database (Neon / Render), and brings menu, price and staff PIN
changes made remotely down to the cafe.

It is the same Barkot Cafe app you already use — same pages, same logins, same 86 dishes — just hosted on a small computer in the cafe instead of only in the cloud.

---

## 1. What you need (low-cost hardware)

| Item | Recommended | Notes |
|---|---|---|
| **Hub computer** (runs the app + database) | Mini-PC (Intel N100, 8 GB RAM, 256 GB SSD) | Best choice: quiet, low power, reliable SSD. |
| | *or* Raspberry Pi 5 (8 GB) with SSD or high-endurance microSD | Cheapest; use a good power supply and cooling. |
| | *or* an old laptop | Works well; keep it plugged in and set it to never sleep when the lid is closed. |
| **Wi-Fi router** | Any decent router already in the cafe | Staff devices and the hub join the same Wi-Fi. A network cable from hub to router is best. |
| **Small UPS battery** | 600–1000 VA UPS | Keeps the hub and router running through short power cuts (very common). |
| Optional: receipt printer | Existing thermal printer | Works over the local network / USB as today. |

Operating system: Ubuntu Server / Debian (or Raspberry Pi OS) 64-bit, with **Docker Engine + Docker Compose plugin** installed
(`curl -fsSL https://get.docker.com | sh`).

Give the hub a **fixed local IP address** in the router settings (DHCP reservation), for example `192.168.1.10`,
so the staff links never change.

---

## 2. Three-step setup

Copy the Barkot Cafe app folder onto the hub computer, open a terminal in the app folder (the folder that contains `server.js`), then:

**Step 1 — create the settings file**
```bash
cp local-hub/.env.hub.example local-hub/.env.hub
```

**Step 2 — edit the secrets**
```bash
nano local-hub/.env.hub
```
- `POSTGRES_PASSWORD` — choose a long local password (letters and digits only).
- `SESSION_SECRET` — paste a random value, e.g. from `openssl rand -hex 32`.
- `CLOUD_DATABASE_URL` — optional. Paste the cloud Postgres URL (Neon / Render) to enable automatic cloud sync.
  Leave it blank to run fully offline with no cloud sync.
- `HUB_ID` — a name for this cafe, e.g. `barkot-addis-main`.
- `HUB_SEED_ON_EMPTY=1` — on the very first start, loads the bundled Barkot menu (all 86 dishes), tables and the
  staging test PINs, so the cafe can work before the first cloud sync. Change the test PINs in Admin afterwards.

Keep `local-hub/.env.hub` private. It is ignored by git (`.env*`) and excluded from the Docker image.

**Step 3 — start the hub**
```bash
docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub up -d --build
```

Check it is running:
```bash
docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub ps
docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub logs -f sync
```
Three services should be up: `db` (local Postgres, data kept in the `barkot_pgdata` volume), `app` (the Barkot Cafe server on port 3000)
and `sync` (cloud sync, every 60 seconds by default). All three restart automatically after a reboot or power cut.

---

## 3. Connecting staff devices on the cafe Wi-Fi

Find the hub's local IP (on the hub: `hostname -I`), for example `192.168.1.10`. On each device connected to the **same Wi-Fi**, open:

| Device | Address |
|---|---|
| Customer menu (QR) | `http://192.168.1.10:3000/` |
| Waiter phones | `http://192.168.1.10:3000/waiter/` |
| Cashier tablet | `http://192.168.1.10:3000/cashier/` |
| Kitchen screen | `http://192.168.1.10:3000/kitchen/` |
| Bar screen | `http://192.168.1.10:3000/bar/` |
| Admin / Manager | `http://192.168.1.10:3000/admin/` |

Replace `192.168.1.10` with your hub's IP, and `3000` with `HUB_PORT` if you changed it.

**Pin to the home screen (works like an app):**
- **Android (Chrome):** open the link → menu **⋮** → **Add to Home screen** / **Install app**.
- **iPhone / iPad (Safari):** open the link → **Share** → **Add to Home Screen**.
- **Windows / kitchen PC (Chrome or Edge):** open the link → install icon in the address bar → **Install**.

Because every device talks to the hub over the local Wi-Fi, orders flow Waiter → Kitchen/Bar → Cashier with no internet at all.

> Note: customer phones that scan a QR code printed with the cloud address will use the cloud. For full offline QR ordering,
> print the table QR codes with the hub address (`http://192.168.1.10:3000/`) and give guests the cafe Wi-Fi.

---

## 4. Daily automatic local backup

The database lives in the Docker volume `barkot_pgdata`. Make a daily compressed backup with cron.

```bash
mkdir -p ~/barkot-backups
crontab -e
```
Add this line (backup every day at 03:30, keep 30 days):
```cron
30 3 * * * cd /path/to/barkot-cafe/app && docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub exec -T db pg_dump -U barkot -d barkot | gzip > $HOME/barkot-backups/barkot-$(date +\%F).sql.gz && find $HOME/barkot-backups -name 'barkot-*.sql.gz' -mtime +30 -delete
```
Change `/path/to/barkot-cafe/app` to the real app folder. Copy backups to a USB stick or cloud drive regularly.

**Restore a backup** (only if needed):
```bash
gunzip -c ~/barkot-backups/barkot-2026-12-31.sql.gz | docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub exec -T db psql -U barkot -d barkot
```

---

## 5. What happens when the internet drops and comes back

- **Internet down:** nothing stops. Orders, kitchen/bar tickets, payments, tips, voids, shifts and stock all run on the hub.
  The sync service notices the cloud is unreachable, writes one calm line in its log
  (`offline: cloud host not reachable ... Nothing lost; queued changes sync on the next cycle.`) and tries again next cycle. It never crashes.
- **Internet back:** on the next cycle (within about 1 minute) the sync automatically:
  - **Pushes local → cloud:** paid and cancelled orders with their items, closed cashier shifts, cash in/out/tip payouts of closed shifts,
    inventory movements, and order audit logs. Each row is remembered in a cloud table `hub_sync_map`, so re-running never duplicates rows,
    and later changes (for example a refund after payment) update the same cloud row.
  - **Pulls cloud → local:** menu sections, dishes and prices, ingredients and recipes, suppliers, waiters, cashiers, settings
    (including salted Admin/Kitchen/Bar PIN hashes) and dish photos stored in the database. Staff can log in offline with the latest PINs.
- **Stock safety:** the cafe floor owns live stock. Sync never overwrites local `current_stock`; stock changes travel as ledger movements.
- **Open tables:** orders that are still open stay on the hub only; they are copied to the cloud once they are paid or cancelled.
- **Cloud sync is optional:** if `CLOUD_DATABASE_URL` is blank, the hub simply runs fully offline.

Useful commands:
```bash
# See sync activity
docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub logs --tail=50 sync
# Run one sync right now
docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub exec sync node local-hub/sync-daemon.js --once
# Update the hub after a new app version (rebuild, data is kept)
docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub up -d --build
# Stop the hub (data is kept)
docker compose -f local-hub/docker-compose.yml --env-file local-hub/.env.hub down
```
Never run `down -v` unless you really want to delete the local database.

---

## 6. Files in this kit

| File | Purpose |
|---|---|
| `Dockerfile` | Builds the Barkot Cafe Node 22 image (production dependencies only), health check on `/healthz`. |
| `Dockerfile.dockerignore` | Keeps secrets, git history and local `node_modules` out of the image. |
| `docker-compose.yml` | Starts `db` (Postgres 17), `app` and `sync`. |
| `.env.hub.example` | Settings template with placeholders only. |
| `entrypoint.sh`, `hub-bootstrap.js` | Prepare a brand-new local database on first start (schema, optional bundled menu). |
| `sync-daemon.js` | Background cloud sync (push sales up, pull menu/staff down). |
| `SETUP-CAFE-HUB.md` | This guide. |
