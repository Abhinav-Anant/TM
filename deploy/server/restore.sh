#!/usr/bin/env bash
# Puts a backup made by backup.sh back. THIS REPLACES the current database and uploaded files.
#   sudo bash restore.sh /var/backups/taskmanager/2026-12-23-020000
# On a new machine: run install.sh first, then this. Optional: APP=/opt/taskmanager YES=true (do not ask)
set -euo pipefail

APP=${APP:-/opt/taskmanager}
from=${1:?give the backup folder, e.g. /var/backups/taskmanager/2026-12-23-020000}
[ -f "$from/database.gz" ] || { echo "$from has no database.gz" >&2; exit 1; }
MONGO_URI=$(sed -n 's/^MONGO_URI=//p' "$APP/.env")
[ -n "$MONGO_URI" ] || { echo "No MONGO_URI in $APP/.env" >&2; exit 1; }

if [ "${YES:-}" != true ]; then
    read -r -p "Replace everything in this installation with $from? Type yes: " answer
    [ "$answer" = yes ] || { echo "Nothing changed."; exit 1; }
fi

# What is there now is saved first, so a wrong restore can itself be undone.
# (keeping every older one: pruning here could delete the very backup being restored.)
APP="$APP" KEEP=100000 bash "$(dirname "$0")/backup.sh"

service=false
# The app is started again even if a step below fails.
restart() { if [ "$service" = true ]; then systemctl start taskmanager; fi; }
if command -v systemctl >/dev/null && systemctl is-active --quiet taskmanager; then service=true; systemctl stop taskmanager; trap restart EXIT; fi
# Emptied first: --drop alone would keep anything created since the backup.
mongosh "$MONGO_URI" --quiet --eval 'db.dropDatabase()' >/dev/null
mongorestore --uri="$MONGO_URI" --archive="$from/database.gz" --gzip --drop --quiet
if [ -f "$from/uploads.tar.gz" ]; then
    rm -rf "$APP/server/uploads"
    tar -xzf "$from/uploads.tar.gz" -C "$APP/server"
    id tm >/dev/null 2>&1 && chown -R tm:tm "$APP/server/uploads"
fi
# Keep this machine's settings, but take the backup's secret so saved passwords and sessions still work.
secret=$(sed -n 's/^JWT_SECRET=//p' "$from/env" 2>/dev/null || true)
if [ -n "$secret" ]; then sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$secret/" "$APP/.env"; fi
echo "restored from $from"
