#!/bin/sh
# Proves a backup can be restored: backs up $SOURCE_DB, restores it into a new empty database,
# and compares the row count of every table. Run in CI after the end-to-end tests have filled the database.
# Needs PGHOST/PGUSER/PGPASSWORD for a server where it may create and drop databases.
set -eu
: "${SOURCE_DB:?Set SOURCE_DB}"
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
target="restore_test_$$"
trap 'rm -rf "$tmp"; dropdb --if-exists "$target" >/dev/null 2>&1 || true' EXIT

files="$tmp/files"
mkdir -p "$files/ab"
echo "hello" >"$files/ab/sample.txt"

PGDATABASE=$SOURCE_DB BACKUP_DIR="$tmp/backups" FILES_DIR="$files" KEEP_DAYS=1 "$here/backup.sh"
backup=$(find "$tmp/backups" -mindepth 1 -maxdepth 1 -type d -name '20*' | head -n1)

createdb "$target"
restored="$tmp/restored-files"
PGDATABASE=$target FILES_DIR="$restored" RESTORE_CONFIRM=yes "$here/restore.sh" "$backup"

counts() {
  psql -d "$1" -At -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1" |
    while read -r t; do echo "$t $(psql -d "$1" -At -c "SELECT count(*) FROM \"$t\"")"; done
}
counts "$SOURCE_DB" >"$tmp/a"
counts "$target" >"$tmp/b"
if ! diff -u "$tmp/a" "$tmp/b"; then
  echo "[test-restore] FAILED: row counts differ" >&2
  exit 1
fi
cmp "$files/ab/sample.txt" "$restored/ab/sample.txt"
echo "[test-restore] OK: $(wc -l <"$tmp/a") tables, $(awk '{ s += $2 } END { print s }' "$tmp/a") rows restored; files restored"
