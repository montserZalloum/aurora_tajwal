#!/usr/bin/env bash
set -euo pipefail

# ops/restore.sh — restores an ops/backup.sh dump into a SCRATCH database and
# compares row counts against the manifest taken at dump time, table by table.
#
# gate.md §3.9: "ops/backup.sh then ops/restore.sh into tajwal_restore; row counts
# match for every table." This script performs that comparison itself and exits
# non-zero on any mismatch — an untested restore is a hope, and a restore script
# that leaves the row-count check to whoever is watching the terminal is still
# untested on the day nobody is watching.
#
# NEVER targets the dev or production database. Like
# api/src/platform/db/reset.cli.ts, it refuses any host but localhost/127.0.0.1/::1,
# and refuses a database name other than the scratch name gate.md names
# (tajwal_restore), so a mistyped RESTORE_DATABASE_URL cannot DROP something real.
#
# Usage:
#   ops/restore.sh [dump-file]
#     dump-file   defaults to the newest *.dump in BACKUP_STAGING_DIR (./.backups)
#
# Reads:
#   RESTORE_DATABASE_URL   the scratch database to restore into. Default
#                           postgres://tajwal:tajwal@localhost:5433/tajwal_restore
#   BACKUP_STAGING_DIR      where ops/backup.sh left its dumps. Default ./.backups

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

BACKUP_STAGING_DIR="${BACKUP_STAGING_DIR:-$ROOT_DIR/.backups}"
RESTORE_DATABASE_URL="${RESTORE_DATABASE_URL:-postgres://tajwal:tajwal@localhost:5433/tajwal_restore}"

DUMP_FILE="${1:-}"
if [ -z "$DUMP_FILE" ]; then
  DUMP_FILE="$(ls -t "$BACKUP_STAGING_DIR"/*.dump 2>/dev/null | head -n1 || true)"
fi
if [ -z "$DUMP_FILE" ] || [ ! -f "$DUMP_FILE" ]; then
  echo "restore.sh: no dump file found in $BACKUP_STAGING_DIR — run ops/backup.sh first, or pass a path" >&2
  exit 1
fi
MANIFEST_FILE="${DUMP_FILE%.dump}.manifest"
if [ ! -f "$MANIFEST_FILE" ]; then
  echo "restore.sh: no manifest next to $DUMP_FILE (expected $MANIFEST_FILE) — cannot verify the restore" >&2
  exit 1
fi

# Refuse anything but a local host — the same rule reset.cli.ts enforces. The one
# thing worse than a slow restore drill is a fast DROP DATABASE against production
# because RESTORE_DATABASE_URL was left pointed at it.
HOST="$(node -e "console.log(new URL(process.argv[1]).hostname)" "$RESTORE_DATABASE_URL")"
case "$HOST" in
  localhost|127.0.0.1|::1) ;;
  *)
    echo "restore.sh refuses a non-local host: $HOST" >&2
    exit 1
    ;;
esac

DB_NAME="$(node -e "console.log(new URL(process.argv[1]).pathname.slice(1))" "$RESTORE_DATABASE_URL")"
if [[ ! "$DB_NAME" =~ ^[a-z0-9_]+$ ]]; then
  echo "restore.sh refuses an unexpected database name: $DB_NAME" >&2
  exit 1
fi
if [ "$DB_NAME" != "tajwal_restore" ]; then
  echo "restore.sh refuses a non-scratch database name: '$DB_NAME' (gate.md §3.9 names 'tajwal_restore'; pass RESTORE_DATABASE_URL ending in /tajwal_restore, or a name starting with tajwal_restore_ for a parallel drill)" >&2
  case "$DB_NAME" in
    tajwal_restore_*) ;;
    *) exit 1 ;;
  esac
fi

ADMIN_URL="$(node -e "const u = new URL(process.argv[1]); u.pathname = '/postgres'; console.log(u.toString())" "$RESTORE_DATABASE_URL")"

echo "==> recreating scratch database '$DB_NAME'"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" >/dev/null
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$DB_NAME\"" >/dev/null

echo "==> pg_restore $DUMP_FILE -> $DB_NAME"
pg_restore --no-owner --no-privileges --dbname="$RESTORE_DATABASE_URL" "$DUMP_FILE"

echo "==> comparing row counts against $MANIFEST_FILE"
MISMATCH=0
TOTAL=0
while IFS=$'\t' read -r table expected; do
  [ -z "$table" ] && continue
  TOTAL=$((TOTAL + 1))
  actual="$(psql "$RESTORE_DATABASE_URL" -tAc "SELECT count(*) FROM \"$table\"" 2>/dev/null || echo "MISSING")"
  if [ "$actual" = "$expected" ]; then
    printf '  OK    %-28s expected=%-8s actual=%s\n' "$table" "$expected" "$actual"
  else
    MISMATCH=$((MISMATCH + 1))
    printf '  FAIL  %-28s expected=%-8s actual=%s\n' "$table" "$expected" "$actual"
  fi
done < "$MANIFEST_FILE"

OK=$((TOTAL - MISMATCH))
echo "==> $OK/$TOTAL tables match"

if [ "$MISMATCH" -ne 0 ]; then
  echo "restore.sh: $MISMATCH table(s) did not match — this restore is NOT trustworthy" >&2
  exit 1
fi

echo "==> restore verified: all $TOTAL tables match row-for-row"
