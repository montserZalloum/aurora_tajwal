import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('R2 billing scope readback requires the guarded QB1 R2 clone.')
const runDir = config.runDir
const org = JSON.parse(readFileSync(path.join(runDir, '..', 'data/qa-org.json'), 'utf8')) as { siteId: string }
const siteId = org.siteId.replaceAll("'", "''")

const raw = readonlyQuery(`
  WITH selected_contract AS (
    SELECT cc.id, cc.contract_number
      FROM site s
      JOIN commercial_contract cc ON cc.client_id = s.client_id AND cc.legal_entity_id = s.legal_entity_id
     WHERE s.id = '${siteId}'
       AND cc.contract_number = 'PHOSPHATE-2026'
       AND cc.valid_from <= DATE '2026-07-31'
       AND (cc.valid_to IS NULL OR cc.valid_to >= DATE '2026-07-01')
     ORDER BY cc.valid_from DESC, cc.id
     LIMIT 1
  ), cohort AS (
    SELECT coalesce(substring(p.name_ar from 'E[0-9]{2}'), substring(p.name_en from 'E[0-9]{2}')) AS alias,
           ec.id AS employment_contract_id,
           ec.work_package_id AS contract_work_package_id
      FROM person p
      JOIN employment_contract ec ON ec.person_id = p.id
     WHERE p.name_ar ~ 'E[0-9]{2}'
       AND ec.status = 'active'
       AND ec.effective_from < DATE '2026-08-01'
       AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-07-01')
  ), cohort_records AS (
    SELECT c.alias,
           ar.id,
           ar.entry_date,
           ar.billable,
           ar.voided_by_reattribution,
           ar.payable_seconds,
           coalesce(ar.work_package_id, ec.work_package_id) AS effective_work_package_id,
           wp.commercial_contract_id,
           ds.status AS daily_sheet_status,
           ai.state AS current_approval_state
      FROM cohort c
      JOIN attendance_record ar ON ar.employment_contract_id = c.employment_contract_id
      JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      LEFT JOIN work_package wp ON wp.id = coalesce(ar.work_package_id, ec.work_package_id)
      LEFT JOIN daily_sheet ds
        ON ds.legal_entity_id = ar.legal_entity_id
       AND ds.department_id = ar.department_id
       AND ds.sheet_date = ar.entry_date
      LEFT JOIN LATERAL (
        SELECT instance.state
          FROM approval_instance instance
         WHERE instance.daily_sheet_id = ds.id
           AND instance.state <> 'superseded'
         ORDER BY instance.cycle DESC
         LIMIT 1
      ) ai ON true
     WHERE ar.entry_date >= DATE '2026-07-01'
       AND ar.entry_date < DATE '2026-08-01'
  ), cohort_summary AS (
    SELECT c.alias,
           count(DISTINCT c.employment_contract_id)::int AS july_active_contracts,
           count(DISTINCT c.employment_contract_id) FILTER (WHERE wp.commercial_contract_id = sc.id)::int AS linked_to_phosphate_contract,
           count(DISTINCT c.employment_contract_id) FILTER (WHERE c.contract_work_package_id IS NULL)::int AS contracts_without_work_package
      FROM cohort c
      LEFT JOIN work_package wp ON wp.id = c.contract_work_package_id
      CROSS JOIN selected_contract sc
     GROUP BY c.alias
  ), record_summary AS (
    SELECT r.alias,
           count(*)::int AS july_attendance_records,
           count(*) FILTER (WHERE r.commercial_contract_id = sc.id AND NOT r.voided_by_reattribution)::int AS phosphate_scope_candidates,
           count(*) FILTER (WHERE r.commercial_contract_id = sc.id AND NOT r.voided_by_reattribution AND r.billable)::int AS phosphate_billable_candidates,
           count(DISTINCT r.entry_date) FILTER (WHERE r.commercial_contract_id = sc.id AND NOT r.voided_by_reattribution)::int AS phosphate_candidate_days,
           count(*) FILTER (WHERE r.commercial_contract_id = sc.id AND NOT r.voided_by_reattribution AND r.current_approval_state = 'completed' AND r.daily_sheet_status = 'locked')::int AS phosphate_candidates_on_completed_sheets,
           count(*) FILTER (WHERE r.commercial_contract_id = sc.id AND NOT r.voided_by_reattribution AND (r.current_approval_state IS DISTINCT FROM 'completed' OR r.daily_sheet_status IS DISTINCT FROM 'locked'))::int AS phosphate_candidates_not_completed,
           coalesce(sum(r.payable_seconds) FILTER (WHERE r.commercial_contract_id = sc.id AND NOT r.voided_by_reattribution), 0)::int AS phosphate_candidate_payable_seconds
      FROM cohort_records r
      CROSS JOIN selected_contract sc
     GROUP BY r.alias
  ), all_scope AS (
    SELECT count(*)::int AS all_july_attendance_records,
           count(*) FILTER (WHERE NOT ar.voided_by_reattribution)::int AS nonvoid_phosphate_scope_candidates,
           count(*) FILTER (WHERE NOT ar.voided_by_reattribution AND ar.billable)::int AS billable_phosphate_scope_candidates,
           count(DISTINCT ar.entry_date) FILTER (WHERE NOT ar.voided_by_reattribution)::int AS phosphate_candidate_days
      FROM selected_contract sc
      JOIN attendance_record ar ON true
      JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      JOIN work_package wp ON wp.id = coalesce(ar.work_package_id, ec.work_package_id)
     WHERE ar.entry_date >= DATE '2026-07-01'
       AND ar.entry_date < DATE '2026-08-01'
       AND wp.commercial_contract_id = sc.id
  )
  SELECT json_build_object(
    'database', current_database(),
    'period', '2026-07',
    'selectedCommercialContract', (SELECT contract_number FROM selected_contract),
    'cohort', coalesce((
      SELECT json_agg(json_build_object(
        'alias', c.alias,
        'activeContracts', c.july_active_contracts,
        'contractsLinkedToSelectedCommercialContract', c.linked_to_phosphate_contract,
        'contractsWithoutWorkPackage', c.contracts_without_work_package,
        'julyAttendanceRecords', coalesce(r.july_attendance_records, 0),
        'selectedContractCandidates', coalesce(r.phosphate_scope_candidates, 0),
        'selectedContractBillableCandidates', coalesce(r.phosphate_billable_candidates, 0),
        'selectedContractCandidateDays', coalesce(r.phosphate_candidate_days, 0),
        'candidatesOnCompletedLockedSheets', coalesce(r.phosphate_candidates_on_completed_sheets, 0),
        'candidatesNotOnCompletedLockedSheets', coalesce(r.phosphate_candidates_not_completed, 0),
        'selectedContractCandidatePayableSeconds', coalesce(r.phosphate_candidate_payable_seconds, 0)
      ) ORDER BY c.alias)
      FROM cohort_summary c
      LEFT JOIN record_summary r ON r.alias = c.alias
    ), '[]'::json),
    'selectedContractScope', (SELECT row_to_json(all_scope) FROM all_scope),
    'interpretation', 'Read-only scope diagnostic on QB1 R2 after the July close. It checks whether cohort employment contracts and July attendance records resolve through work-package links to the selected PHOSPHATE-2026 commercial contract. Completed approval counts are a limited status read, not a full fingerprint predicate.'
  )::text`, { name: 'gx-b1-r2-billing-scope-readback', config }).result.trim()

const output = raw ? JSON.parse(raw) : null
if (!output) throw new Error('Billing scope readback returned no rows.')
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/gx-b1-r2-billing-scope-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
