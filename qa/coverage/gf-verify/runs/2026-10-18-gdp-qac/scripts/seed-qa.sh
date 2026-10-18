#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET="${1:-tajwal_qa_gdpc_g88_june_carry}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
[[ "$TARGET" == tajwal_qa_gdpc_g88_june_carry || "$TARGET" == tajwal_qa_gdpc_g88_june_carry_retry ]] || { echo 'GDP-QAC seed refused: target is not an explicitly assigned lane clone.' >&2; exit 1; }
rtk bash "$SCRIPT_DIR/guard-db.sh" "$TARGET"
manifest_path="$RUN_DIR/data/qa-org.tmp.json"
trap 'rtk rm -f "$manifest_path"' EXIT
rtk mkdir -p "$RUN_DIR/data"

DATABASE_URL="$DATABASE_URL" rtk pnpm -C "$WORKTREE/api" exec tsx "$SCRIPT_DIR/seed-access-control.ts"
rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "
  SELECT json_build_object(
    'legalEntityId',p.legal_entity_id,
    'clientId',s.client_id,
    'siteId',ec.site_id,
    'departmentId',ec.department_id,
    'prefix','QA-GDPC-G88',
    'compositePersonas',json_build_array('attendance_manager','department_head')
  )
  FROM advance a
  JOIN person p ON p.id=a.person_id
  JOIN employment_contract ec ON ec.id=p.primary_contract_id
  JOIN site s ON s.id=ec.site_id
  WHERE a.voucher_no='QA-SHUT0405-ADV-S002'
  LIMIT 1" >"$manifest_path"
[[ -s "$manifest_path" ]] || { echo 'GDP-QAC seed could not resolve the existing S002 organization.' >&2; exit 1; }
DATABASE_URL="$DATABASE_URL" QA_EXPECTED_DB="$EXPECTED_DB" QA_SEED_PASSWORD="$QA_SEED_PASSWORD" \
  rtk pnpm -C "$WORKTREE/api" db:seed:qa "$manifest_path" >/dev/null

permission_count="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM permission WHERE code IN ('payroll.leave.correct','payroll.leave.correct_approve')")"
hr_grant_count="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM role_permission rp JOIN role r ON r.id=rp.role_id JOIN permission p ON p.id=rp.permission_id WHERE r.code='hr' AND p.code IN ('payroll.leave.correct','payroll.leave.correct_approve')")"
worked_reason_count="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM reason_code WHERE domain='leave_correction' AND name_ar='عمل الموظف خلال الإجازة' AND retired_at IS NULL")"
[[ "$permission_count" == 2 && "$hr_grant_count" == 2 && "$worked_reason_count" -ge 1 ]] || {
  echo 'GDP-QAC seed verification failed for correction permissions or employee_worked reason.' >&2
  exit 1
}
printf 'GDP-QAC SEED PASS access-control=4 QA-personas=5 reason-codes=loaded database=%s\n' "$EXPECTED_DB"
