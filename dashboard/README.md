# Field Dashboard (PERN)

A web dashboard for Rescaling field data: camera deployments per day and per operator, with
duplicate and shared-device flags, plus operator shift performance.

- **P**ostgreSQL: stores everything (deployments are kept forever, so history builds up)
- **E**xpress + **N**ode: login, API, and a job that pulls from Rescaling every 5 minutes
- **R**eact (Vite): the dashboard

```
dashboard/
  server/src/
    index.js       Express app: serves /api and the built React app
    sync.js        Pulls from Rescaling every SYNC_MINUTES and saves to Postgres
    rescaling.js   Rescaling API client (logs in, re-logs in when the token expires)
    routes.js      /api/days, /api/summary, /api/deployments, /api/shifts, /api/status, /api/sync
    auth.js        Dashboard login (JWT, 12 h), brute-force guard
    schema.sql     Tables (created automatically on start)
  client/src/      React pages: Login, Deployments (+ operator panel), Shift performance
  Dockerfile, docker-compose.yml
```

## What the numbers mean

- **Devices deployed**: per operator per day, each device counted **once**. Rescaling's own count
  includes repeats; the dashboard subtracts them (the original count shows as "incl. repeats").
- **Duplicates** (red, ⚠): the same operator deployed the same device more than once that day.
- **Shared devices** (orange, ⇄): a device that two or more operators deployed the same day.
  It still counts for each operator.
- **Log completeness**: Rescaling returns at most the newest 500 deployments per request. Because
  the server syncs every 5 minutes and keeps every row it has seen, days it is running through are
  captured in full. Older busy days (from before the first sync) may be partial; the dashboard
  says so on those days.
- **Shift performance**: Rescaling processes shifts about 2 days late.

## Run locally

Needs Node 20+ and a Postgres database.

```bash
cp .env.example .env              # fill it in; set DATABASE_URL to your local database
cd server && npm install && cd ..
cd client && npm install && npm run build && cd ..
node server/src/index.js          # http://localhost:3000
```

For front-end work with hot reload, run the server as above and, in another terminal,
`cd client && npm run dev` (http://localhost:5173; API calls go to the server).

## Deploy

### Option A: any Linux server / VPS with Docker (simplest)

```bash
cp .env.example .env              # fill in POSTGRES_PASSWORD, DASHBOARD_*, JWT_SECRET, RESCALING_*
docker compose up -d --build
```

The dashboard runs on port 3000. Put it behind HTTPS (for example Caddy or Nginx with Let's Encrypt,
or Cloudflare Tunnel) before sharing the link, because people log in over it.

### Option B: Render / Railway (managed)

1. Push this `dashboard/` folder to a GitHub repo (`.env` is git-ignored; keep it that way).
2. Create a **PostgreSQL** database on the platform and copy its connection URL.
3. Create a **Web Service** from the repo using the `Dockerfile`.
4. Add the environment variables from `.env.example`, with `DATABASE_URL` = the database URL.
5. Keep it to **one** instance, and on a plan that doesn't sleep. The 5-minute sync runs inside the
   web server, so a free instance that sleeps stops syncing.

## Operations

- **Sync now**: button in the top bar (or `POST /api/sync`).
- **Sync status**: green dot = last sync OK; red = last sync failed (hover for the error).
  History is in the `sync_runs` table.
- **Change filters** (country, team, timezone, how many days are re-pulled): environment
  variables, see `.env.example`.
- **Change the dashboard password**: update `DASHBOARD_PASSWORD` and restart. Changing
  `JWT_SECRET` also logs everyone out.
