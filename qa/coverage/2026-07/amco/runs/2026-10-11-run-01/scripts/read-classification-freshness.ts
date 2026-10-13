import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO classification freshness readback requires the guarded working DB and 3560/4733 stack.')
}

const read = <T>(name: string, sql: string): T => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as T
const departments = "('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')"
const contractScopes = `
  SELECT d.id AS department_id, d.code, array_agg(ec.id ORDER BY ec.id) AS contract_ids
    FROM department d
    JOIN employment_contract ec ON ec.department_id=d.id
   WHERE d.code IN ${departments}
   GROUP BY d.id, d.code
`
const output = {
  database: config.expectedDb,
  contracts: read('amco-classification-contract-sample', `
    SELECT COALESCE(json_agg(json_build_object(
      'job_number', p.master_job_number, 'person_id', ec.person_id, 'contract_id', ec.id,
      'department_code', d.code, 'effective_from', ec.effective_from,
      'effective_to', ec.effective_to, 'attendance_type', ec.attendance_type,
      'first_rule_set_id', sample.rule_set_id, 'first_rule_set_version', sample.rule_set_version,
      'first_classifier_version', sample.classifier_version,
      'current_classifier_version', public.classifier_version()
    ) ORDER BY d.code, p.master_job_number), '[]'::json)::text
      FROM employment_contract ec
      JOIN person p ON p.id=ec.person_id
      JOIN department d ON d.id=ec.department_id AND d.code IN ${departments}
      LEFT JOIN LATERAL (
        SELECT dc.rule_set_id, dc.rule_set_version, dc.classifier_version
          FROM day_classification dc
          JOIN attendance_record ar ON ar.id=dc.attendance_record_id
         WHERE ar.employment_contract_id=ec.id
           AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
         ORDER BY ar.entry_date, ar.id
         LIMIT 1
      ) sample ON true
  `),
  coverage_by_department: read('amco-classification-coverage-by-department', `
    WITH contract_scopes AS (${contractScopes})
    SELECT COALESCE(json_object_agg(cs.code, coverage.rows), '{}'::json)::text
      FROM contract_scopes cs
      CROSS JOIN LATERAL (
        SELECT COALESCE(json_agg(to_jsonb(c) ORDER BY c.employment_contract_id), '[]'::json) AS rows
          FROM classification_coverage(cs.contract_ids, DATE '2026-07-01', DATE '2026-07-31') c
      ) coverage
  `),
  gap_counts: read('amco-classification-gap-counts', `
    WITH contract_scopes AS (${contractScopes}), gaps AS (
      SELECT cs.code, g.* FROM contract_scopes cs
      CROSS JOIN LATERAL classification_coverage_gaps(cs.contract_ids, DATE '2026-07-01', DATE '2026-07-31') g
    )
    SELECT COALESCE(json_agg(json_build_object(
      'department_code', code, 'gap', gap, 'count', n,
      'from', first_date, 'to', last_date, 'with_halt', with_halt
    ) ORDER BY code, gap), '[]'::json)::text
      FROM (
        SELECT code, gap, count(*)::int AS n, min(entry_date) AS first_date, max(entry_date) AS last_date,
               count(*) FILTER (WHERE halt IS NOT NULL)::int AS with_halt
          FROM gaps GROUP BY code, gap
      ) grouped
  `),
  gap_samples: read('amco-classification-gap-samples', `
    WITH contract_scopes AS (${contractScopes}), gaps AS (
      SELECT cs.code, g.* FROM contract_scopes cs
      CROSS JOIN LATERAL classification_coverage_gaps(cs.contract_ids, DATE '2026-07-01', DATE '2026-07-31') g
    )
    SELECT COALESCE(json_agg(json_build_object(
      'department_code', g.code, 'attendance_record_id', g.attendance_record_id,
      'employment_contract_id', g.employment_contract_id, 'entry_date', g.entry_date,
      'gap', g.gap, 'job_number', p.master_job_number, 'payable_seconds', ar.payable_seconds,
      'record_updated_at', ar.updated_at, 'actual_seconds', dc.actual_seconds,
      'day_classification_id', dc.id, 'rule_set_id', dc.rule_set_id,
      'rule_set_version', dc.rule_set_version, 'classifier_version', dc.classifier_version,
      'halt', g.halt
    ) ORDER BY g.code, g.entry_date, p.master_job_number) FILTER (WHERE g.attendance_record_id IS NOT NULL), '[]'::json)::text
      FROM (SELECT * FROM gaps ORDER BY code, entry_date, employment_contract_id LIMIT 40) g
      JOIN attendance_record ar ON ar.id=g.attendance_record_id
      JOIN person p ON p.id=ar.person_id
      LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
  `),
  classification_requests: read('amco-classification-requests', `
    WITH contract_scopes AS (${contractScopes})
    SELECT COALESCE(json_agg(json_build_object(
      'id', cr.id, 'scope_kind', cr.scope_kind, 'scope_ref', cr.scope_ref,
      'department_code', d.code, 'period', trim(cr.period::text), 'status', cr.status,
      'source_kind', cr.source_kind, 'attempts', cr.attempts, 'last_error_code', cr.last_error_code,
      'last_error', cr.last_error, 'run_id', cr.run_id, 'requested_at', cr.requested_at,
      'started_at', cr.started_at, 'finished_at', cr.finished_at
    ) ORDER BY cr.requested_at DESC, cr.id DESC), '[]'::json)::text
      FROM classification_request cr
      LEFT JOIN department d ON cr.scope_kind='department' AND d.id=cr.scope_ref
     WHERE trim(cr.period::text)='2026-07'
       AND (d.code IN ${departments} OR (cr.scope_kind='contract' AND cr.scope_ref IN (SELECT unnest(contract_ids) FROM contract_scopes)))
  `),
  classification_runs: read('amco-classification-runs', `
    WITH contract_scopes AS (${contractScopes})
    SELECT COALESCE(json_agg(json_build_object(
      'id', cr.id, 'scope_kind', cr.scope_kind, 'scope_ref', cr.scope_ref,
      'department_code', d.code, 'period', cr.period, 'trigger_kind', cr.trigger_kind,
      'status', cr.status, 'record_count', cr.record_count, 'changed_count', cr.changed_count,
      'unchanged_count', cr.unchanged_count, 'halted_count', cr.halted_count,
      'queue_items_opened', cr.queue_items_opened, 'queue_items_closed', cr.queue_items_closed,
      'rule_set_id', cr.rule_set_id, 'started_at', cr.started_at, 'finished_at', cr.finished_at
    ) ORDER BY cr.started_at DESC, cr.id DESC), '[]'::json)::text
      FROM classification_run cr
      LEFT JOIN department d ON cr.scope_kind='department' AND d.id=cr.scope_ref
     WHERE cr.period='2026-07'
       AND (d.code IN ${departments} OR (cr.scope_kind='contract' AND cr.scope_ref IN (SELECT unnest(contract_ids) FROM contract_scopes)))
  `),
  roster_refresh: read('amco-classification-roster-refresh', `
    SELECT COALESCE(json_agg(json_build_object(
      'department_code', code, 'contracts_with_queue', n,
      'outstanding_for_classification', outstanding,
      'reasons', reasons
    ) ORDER BY code), '[]'::json)::text
      FROM (
        SELECT d.code,
               count(q.employment_contract_id)::int AS n,
               count(q.employment_contract_id) FILTER (WHERE q.generation > COALESCE(c.consumed_generation,0))::int AS outstanding,
               json_agg(DISTINCT q.reason) FILTER (WHERE q.reason IS NOT NULL) AS reasons
          FROM employment_contract ec
          JOIN department d ON d.id=ec.department_id AND d.code IN ${departments}
          LEFT JOIN rostering_projection_refresh_queue q ON q.employment_contract_id=ec.id AND q.period='2026-07'
          LEFT JOIN rostering_refresh_consumption c ON c.employment_contract_id=ec.id AND c.period='2026-07' AND c.consumer='classification'
         GROUP BY d.code
      ) q
  `),
  payroll_runs: read('amco-classification-payroll-runs', `
    SELECT COALESCE(json_agg(json_build_object('id', pr.id, 'status', pr.status, 'department_code', d.code) ORDER BY d.code), '[]'::json)::text
      FROM payroll_run pr
      JOIN accounting_period ap ON ap.id=pr.accounting_period_id
      JOIN department d ON d.id=ap.department_id AND d.code IN ${departments}
     WHERE trim(ap.year_month::text)='2026-07'
  `),
}

const outputPath = path.join(config.runDir, 'data', 'classification-freshness-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
