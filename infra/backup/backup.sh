#!/bin/sh
# Backs up the database (pg_dump custom format) and uploaded files into $BACKUP_DIR/<UTC timestamp>/,
# with a SHA256SUMS file, then deletes backups older than $KEEP_DAYS days.
# Uses the standard PG* variables (PGHOST, PGUSER, PGPASSWORD, PGDATABASE) for the connection.
set -eu

: "${BACKUP_DIR:?Set BACKUP_DIR}"
KEEP_DAYS=${KEEP_DAYS:-14}
FILES_DIR=${FILES_DIR:-}

ts=$(date -u +%Y%m%dT%H%M%SZ)
work="$BACKUP_DIR/.$ts.partial"
mkdir -p "$work"
trap 'rm -rf "$work"' EXIT

echo "[backup] dumping database $PGDATABASE"
pg_dump --format=custom --no-owner --file="$work/db.dump"

if [ -n "$FILES_DIR" ] && [ -d "$FILES_DIR" ]; then
  echo "[backup] archiving files from $FILES_DIR"
  tar -C "$FILES_DIR" -czf "$work/files.tar.gz" .
fi

(cd "$work" && sha256sum ./* >SHA256SUMS)
# Only complete backups get their final name.
mv "$work" "$BACKUP_DIR/$ts"
trap - EXIT
echo "[backup] done: $BACKUP_DIR/$ts ($(du -sh "$BACKUP_DIR/$ts" | cut -f1))"

find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$KEEP_DAYS" -print -exec rm -rf {} +
