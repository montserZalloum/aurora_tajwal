#!/usr/bin/env bash
set -euo pipefail

# ops/backup.sh — pg_dump (custom format) plus the attachments volume, to an
# OFF-BOX target.
#
# Why this exists (spec §7, PRD §7.6, third meeting §5.5, DD-2): the production
# deployment is ONE Hostinger VPS — 16 GB RAM, one 320 GB spinning HDD, application
# and database on the same box, no second machine to fail over to, no managed
# backup service. A backup that lives on the disk it is protecting is not a
# backup — it dies with the disk it was meant to survive. So this script's whole
# job, after the dump itself, is getting the result OFF this box.
#
# This script only produces and (if configured) ships the backup. It does not
# restore and it does not compare row counts — that is ops/restore.sh, on purpose:
# a script that both writes and grades its own homework is the thing gate.md §3.9
# exists to distrust. What this script DOES write is a manifest of row counts
# taken at dump time, so restore.sh can compare against a fact recorded when the
# source database was known-good, not a live query against a source that may have
# changed (or may be unreachable) by the time someone runs the drill.
#
# Usage:
#   ops/backup.sh
#
# Reads (from the environment, or the repo-root .env if present):
#   DATABASE_URL           the database to back up — the production DB in prod,
#                           the dev DB (tajwal_dev) locally. Required.
#   TAJWAL_OBJECT_ROOT      the attachments volume (PD-2: local-volume ObjectStore,
#                           kept on a disk/mount SEPARATE from the database's —
#                           third meeting §5.5). Default ./.data/objects.
#   BACKUP_STAGING_DIR      where the dump, manifest and attachments archive land
#                           before being shipped off-box. Default ./.backups.
#   BACKUP_OFFSITE_TARGET   an rsync destination (user@host:/path) OFF this VPS.
#                           REQUIRED in production. If unset, the backup is staged
#                           locally only and this script says so loudly rather than
#                           reporting success — see docs/ops/capacity.md.
#
# Produces, per run, named by a UTC timestamp:
#   <staging>/tajwal_<STAMP>.dump            pg_dump -Fc (custom format)
#   <staging>/tajwal_<STAMP>.manifest         "<table>\t<row count>" per table
#   <staging>/tajwal_<STAMP>_objects.tar.gz   the attachments volume, tarred

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

: "${DATABASE_URL:?DATABASE_URL is required (set it, or put it in the repo-root .env)}"
TAJWAL_OBJECT_ROOT="${TAJWAL_OBJECT_ROOT:-$ROOT_DIR/.data/objects}"
# .env's TAJWAL_OBJECT_ROOT is relative to the repo root, not to wherever this
# script happens to be invoked from — resolve it explicitly rather than trusting CWD.
case "$TAJWAL_OBJECT_ROOT" in
  /*) ;;
  *) TAJWAL_OBJECT_ROOT="$ROOT_DIR/$TAJWAL_OBJECT_ROOT" ;;
esac
BACKUP_STAGING_DIR="${BACKUP_STAGING_DIR:-$ROOT_DIR/.backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "$BACKUP_STAGING_DIR"

DUMP_FILE="$BACKUP_STAGING_DIR/tajwal_${STAMP}.dump"
MANIFEST_FILE="$BACKUP_STAGING_DIR/tajwal_${STAMP}.manifest"
OBJECTS_FILE="$BACKUP_STAGING_DIR/tajwal_${STAMP}_objects.tar.gz"

echo "==> pg_dump (custom format) -> $DUMP_FILE"
pg_dump --format=custom --no-owner --no-privileges --file="$DUMP_FILE" "$DATABASE_URL"

echo "==> row-count manifest -> $MANIFEST_FILE"
# One row per top-level (non-partition) table — the same set restore.sh compares
# against after a real restore. Partition children are covered by their parent's
# count; schema_migration is runner bookkeeping, not business data.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "
  SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r','p')
     AND c.relispartition = false
     AND c.relname <> 'schema_migration'
   ORDER BY 1
" | while IFS= read -r table; do
  [ -z "$table" ] && continue
  count="$(psql "$DATABASE_URL" -tAc "SELECT count(*) FROM \"$table\"")"
  printf '%s\t%s\n' "$table" "$count"
done > "$MANIFEST_FILE"

echo "    $(wc -l < "$MANIFEST_FILE" | tr -d ' ') tables recorded"

if [ -d "$TAJWAL_OBJECT_ROOT" ]; then
  echo "==> attachments volume ($TAJWAL_OBJECT_ROOT) -> $OBJECTS_FILE"
  tar -czf "$OBJECTS_FILE" -C "$(dirname "$TAJWAL_OBJECT_ROOT")" "$(basename "$TAJWAL_OBJECT_ROOT")"
else
  echo "==> attachments volume ($TAJWAL_OBJECT_ROOT) does not exist — nothing to archive yet" >&2
fi

if [ -n "${BACKUP_OFFSITE_TARGET:-}" ]; then
  echo "==> shipping off-box: $BACKUP_OFFSITE_TARGET"
  FILES=("$DUMP_FILE" "$MANIFEST_FILE")
  [ -f "$OBJECTS_FILE" ] && FILES+=("$OBJECTS_FILE")
  rsync -av "${FILES[@]}" "$BACKUP_OFFSITE_TARGET/"
  echo "==> off-box copy confirmed at $BACKUP_OFFSITE_TARGET"
else
  cat >&2 <<EOF

WARNING: BACKUP_OFFSITE_TARGET is not set. This backup is staged at
$BACKUP_STAGING_DIR — on the SAME 320 GB HDD it is meant to protect (DD-2: app
and database share one disk on one VPS, no second machine). A backup that lives
on the disk it is protecting is not a backup. Set BACKUP_OFFSITE_TARGET to an
rsync destination (user@host:/path) reachable from a cron job on this VPS before
this is relied on in production. See docs/ops/capacity.md and
docs/ops/threat-model.md.
EOF
fi

echo "==> backup complete"
echo "$DUMP_FILE"
