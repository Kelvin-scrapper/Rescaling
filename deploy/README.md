# Rescaling Ops: internal server

Runs the whole system (dashboard, API with its 5-minute Rescaling sync, and
Postgres) on one machine on the office network. Staff open it in a browser at
`http://<server-name-or-ip>`.

```
deploy/                  <- this folder: docker-compose.yml, .env, backup.sh
rescaling-api/           <- built into the "api" container
rescaling-dashboard/     <- built into the "web" container (nginx)
```

## What the server needs

| | |
|---|---|
| OS | Linux (Ubuntu 22.04/24.04 recommended) or Windows with Docker Desktop |
| CPU / RAM | 1 vCPU, **1 GB RAM** is plenty (the system uses ~300 MB) |
| Disk | 10 GB free (data grows ~250 MB/year) |
| Software | Docker Engine + Docker Compose plugin |
| Network in | Staff PCs reach it on port 80 (or `WEB_PORT`) |
| Network out | HTTPS to `api.rescaling.ai` (the sync) and to Docker Hub / npm while building |

Nothing else is exposed: the API and the database are only reachable inside Docker.

## First install

```bash
# 1. Install Docker (Ubuntu)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER      # then log out and back in

# 2. Get the code
git clone https://github.com/Kelvin-scrapper/Rescaling.git
cd Rescaling/deploy

# 3. Settings
cp .env.example .env
nano .env        # set POSTGRES_PASSWORD, JWT_SECRET (openssl rand -hex 32),
                 # SEED_ADMIN_PASSWORD, RESCALING_USERNAME, RESCALING_PASSWORD
chmod 600 .env

# 4. Start
docker compose up -d --build
docker compose logs -f api       # wait for "[sync] ok: ..." then Ctrl+C
```

Open `http://<server-ip>` from any office PC and sign in as `admin@execo.com`
with `SEED_ADMIN_PASSWORD`.

**A friendly name:** ask IT to add a DNS record on the office network (for example
`rescaling.execo.local` → the server's IP), so staff don't need the IP.

## Day to day

| Task | Command (in `deploy/`) |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f api` |
| Update to new code | `git pull` then `docker compose up -d --build` |
| Manage accounts | sign in as an Admin → **Users** (add, edit role, reset password, deactivate) |
| See who signed in | sign in as an Admin → **Logs** |
| Restart | `docker compose restart` |
| Stop | `docker compose down` (data is kept in the `db_data` volume) |
| Reset admin password | change `SEED_ADMIN_PASSWORD` in `.env`, then `docker compose up -d` |

The containers restart on their own after a reboot or crash (`restart: unless-stopped`).
On Windows, set Docker Desktop to start when the machine boots.

## Backups

```bash
chmod +x backup.sh
./backup.sh                       # one now
crontab -e                        # nightly at 02:30:
30 2 * * * $HOME/Rescaling/deploy/backup.sh >> $HOME/rescaling-backup.log 2>&1
```

Copy `~/rescaling-backups` to another machine or a shared drive as well.
Restore steps are at the top of `backup.sh`.

## Notes

- **HTTPS:** on an internal network plain HTTP works, but passwords then cross the
  LAN unencrypted. If IT has an internal certificate (or you use the planned public
  access below), terminate HTTPS in front of the `web` container.
- **Only one copy should sync.** If the old local version or another server is also
  running the sync for the same team, stop it, so two copies aren't polling
  Rescaling.
- **Accounts:** only `@execo.com` emails can sign in (`ALLOWED_EMAIL_DOMAINS`).
