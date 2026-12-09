#!/bin/sh
# Runs backup.sh every day at $BACKUP_AT (HH:MM, in $TZ), forever. Used by the Docker Compose "backup" service.
set -eu
BACKUP_AT=${BACKUP_AT:-02:30}
while true; do
  now=$(date +%s)
  next=$(date -d "today $BACKUP_AT" +%s 2>/dev/null || date -D "%H:%M" -d "$BACKUP_AT" +%s)
  [ "$next" -le "$now" ] && next=$((next + 86400))
  echo "[backup] next backup at $(date -d "@$next" 2>/dev/null || date -r "$next")"
  sleep $((next - now))
  /backup/backup.sh || echo "[backup] FAILED" >&2
done
