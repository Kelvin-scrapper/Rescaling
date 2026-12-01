#!/usr/bin/env bash
# Backs up the Rescaling Ops database, keeping the last KEEP_DAYS days.
#
# Run on the server from anywhere (it cds to this folder). Nightly via cron:
#   crontab -e
#   30 2 * * * /path/to/deploy/backup.sh >> $HOME/rescaling-backup.log 2>&1
#
# Settings (environment variables):
#   BACKUP_DIR  where backups go          (default: $HOME/rescaling-backups)
#   KEEP_DAYS   delete backups older than (default: 30)
# Copy BACKUP_DIR to another machine too: a backup on the same disk won't
# survive losing the server.
#
# Restore (stop the api first so nothing writes meanwhile):
#   docker compose stop api
#   docker compose exec -T db pg_restore -U postgres -d rescaling_api --clean --if-exists < db-<stamp>.dump
#   docker compose start api
set -euo pipefail

cd "$(dirname "$0")"

BACKUP_DIR="${BACKUP_DIR:-$HOME/rescaling-backups}"
KEEP_DAYS="${KEEP_DAYS:-30}"
DB_NAME="$(grep -E '^POSTGRES_DB=' .env 2>/dev/null | tail -n1 | cut -d= -f2- | tr -d "\"' " || true)"
DB_NAME="${DB_NAME:-rescaling_api}"
STAMP="$(date +%Y-%m-%d_%H%M)"

mkdir -p "$BACKUP_DIR"
DB_FILE="$BACKUP_DIR/db-$STAMP.dump"

# Write to a .partial file and rename on success, so a failed run never leaves
# something that looks like a good backup.
trap 'rm -f "$DB_FILE.partial"' EXIT
docker compose exec -T db pg_dump -U postgres -Fc "$DB_NAME" > "$DB_FILE.partial"
mv "$DB_FILE.partial" "$DB_FILE"

find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.dump' -mtime +"$KEEP_DAYS" -delete

echo "$(date -Is) backup ok: $(du -h "$DB_FILE" | cut -f1) -> $DB_FILE"
