#!/usr/bin/env bash
# Saves this installation's database, uploaded files and settings. install.sh runs it every night.
#   sudo bash backup.sh
# Optional: APP=/opt/taskmanager BACKUP_DIR=/var/backups/taskmanager KEEP=14
# A backup on the same disk does not survive that disk: copy BACKUP_DIR to another machine or drive.
set -euo pipefail

APP=${APP:-/opt/taskmanager}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/taskmanager}
KEEP=${KEEP:-14}
MONGO_URI=$(sed -n 's/^MONGO_URI=//p' "$APP/.env")
[ -n "$MONGO_URI" ] || { echo "No MONGO_URI in $APP/.env" >&2; exit 1; }

umask 077
out="$BACKUP_DIR/$(date +%Y-%m-%d-%H%M%S)"
if [ -e "$out" ]; then out="$out-$$"; fi
mkdir -p "$out.part"
mongodump --uri="$MONGO_URI" --archive="$out.part/database.gz" --gzip --quiet
if [ -d "$APP/server/uploads" ]; then tar -czf "$out.part/uploads.tar.gz" -C "$APP/server" uploads; fi
# The settings hold the secrets: without the same JWT_SECRET, saved mail passwords cannot be read back.
cp "$APP/.env" "$out.part/env"
mv "$out.part" "$out"

# Keep the newest $KEEP.
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' ! -name '*.part' | sort -r | tail -n +"$((KEEP + 1))" | xargs -r rm -rf
echo "backup saved in $out"
