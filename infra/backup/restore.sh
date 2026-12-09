#!/bin/sh
# Restores a backup made by backup.sh: checks its checksums, replaces the database's contents and, if the backup
# has files and FILES_DIR is set, replaces the uploaded files. Stop the app (web, realtime, worker) first.
# Usage: RESTORE_CONFIRM=yes restore.sh /backups/20250131T213000Z
set -eu

src=${1:?Usage: restore.sh <backup directory>}
[ -f "$src/db.dump" ] || { echo "No db.dump in $src" >&2; exit 1; }
if [ "${RESTORE_CONFIRM:-}" != "yes" ]; then
  echo "This replaces everything in database $PGDATABASE${FILES_DIR:+ and $FILES_DIR}. Set RESTORE_CONFIRM=yes to go ahead." >&2
  exit 1
fi

echo "[restore] checking checksums"
(cd "$src" && sha256sum -c SHA256SUMS)

echo "[restore] restoring database $PGDATABASE"
pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error --dbname="$PGDATABASE" "$src/db.dump"

if [ -f "$src/files.tar.gz" ] && [ -n "${FILES_DIR:-}" ]; then
  echo "[restore] restoring files into $FILES_DIR"
  mkdir -p "$FILES_DIR"
  find "$FILES_DIR" -mindepth 1 -delete
  tar -C "$FILES_DIR" -xzf "$src/files.tar.gz"
fi
echo "[restore] done"
