import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('Classification alias read-back requires the guarded QB1 clone.')
const runDir = config.runDir
const input = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-independent-oracle.json'), 'utf8')) as {
  rows: Array<{ alias: string }>
}
const org = JSON.parse(readFileSync(path.join(runDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const aliases = input.rows.map((row) => row.alias).sort()
if (aliases.length !== 11 || new Set(aliases).size !== 11) throw new Error('Expected the 11-person Phosphate cohort aliases.')
const escapedAliases = aliases.map((alias) => `'موظف اختبار ${alias.replaceAll("'", "''")}'`).join(', ')
const escapedAliasValues = aliases.map((alias) => `'${alias.replaceAll("'", "''")}'`).join(', ')
const departmentId = org.departmentId.replaceAll("'", "''")

const query = `
WITH cohort_aliases AS MATERIALIZED (
  SELECT unnest(ARRAY[${escapedAliasValues}]::text[]) AS alias
), target AS MATERIALIZED (
  SELECT regexp_replace(p.name_ar, '^موظف اختبار ', '') AS alias,
         ar.id AS attendance_record_id,
         ar.legal_entity_id,
         ar.department_id,
         ar.entry_date,
         ar.payable_seconds,
         dc.id AS day_classification_id,
         dc.actual_seconds,
         dc.rule_set_id AS stored_rule_set_id,
         dc.rule_set_version AS stored_rule_set_version,
         dc.classifier_version AS stored_classifier_version
    FROM attendance_record ar
    JOIN employment_contract ec ON ec.id = ar.employment_contract_id
    JOIN person p ON p.id = ar.person_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
   WHERE ar.entry_date >= DATE '2026-07-01'
     AND ar.entry_date < DATE '2026-08-01'
     AND ec.effective_from <= ar.entry_date
     AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
     AND p.name_ar IN (${escapedAliases})
), annotated AS MATERIALIZED (
  SELECT t.*,
         current_rule.rule_set_version AS effective_rule_set_version,
         public.classifier_version() AS current_classifier_version,
         EXISTS (
           SELECT 1
             FROM daily_sheet ds
             JOIN approval_instance ai
               ON ai.daily_sheet_id = ds.id
              AND ai.legal_entity_id = ds.legal_entity_id
              AND ai.state = 'completed'
             JOIN approval_chain ac
               ON ac.id = ai.chain_id
              AND ac.legal_entity_id = ai.legal_entity_id
            WHERE ds.legal_entity_id = t.legal_entity_id
              AND ds.department_id = t.department_id
              AND ds.sheet_date = t.entry_date
              AND EXISTS (
                SELECT 1 FROM approval_station station
                 WHERE station.chain_id = ac.id
                   AND station.station_kind = 'client_rep'
                   AND station.sequence = (SELECT max(last_station.sequence)
                                             FROM approval_station last_station
                                            WHERE last_station.chain_id = ac.id)
              )
              AND NOT EXISTS (
                SELECT 1 FROM approval_instance newer
                 WHERE newer.daily_sheet_id = ds.id
                   AND newer.legal_entity_id = ds.legal_entity_id
                   AND newer.cycle > ai.cycle
                   AND newer.state <> 'superseded'
              )
         ) AS client_final
    FROM target t
    LEFT JOIN LATERAL (
      SELECT rs.version AS rule_set_version
        FROM rule_set rs
       WHERE rs.legal_entity_id = t.legal_entity_id
         AND rs.kind = 'system'
         AND rs.status IN ('active', 'superseded')
         AND rs.effective_from <= t.entry_date
         AND (rs.effective_to IS NULL OR t.entry_date < rs.effective_to)
       LIMIT 1
    ) current_rule ON TRUE
)
SELECT json_build_object(
  'database', current_database(),
  'period', '2026-07',
  'cohortTotals', (
    SELECT json_build_object(
      'attendanceRows', count(*)::int,
      'classifiedRows', count(*) FILTER (WHERE day_classification_id IS NOT NULL)::int,
      'clientFinalRows', count(*) FILTER (WHERE client_final)::int,
      'clientFinalRowsWithRuleVersionMismatch', count(*) FILTER (
        WHERE client_final AND effective_rule_set_version IS NOT NULL
          AND stored_rule_set_version IS DISTINCT FROM effective_rule_set_version
      )::int,
      'storedRuleVersions', COALESCE(array_agg(DISTINCT stored_rule_set_version ORDER BY stored_rule_set_version)
        FILTER (WHERE stored_rule_set_version IS NOT NULL), ARRAY[]::int[]),
      'effectiveRuleVersions', COALESCE(array_agg(DISTINCT effective_rule_set_version ORDER BY effective_rule_set_version)
        FILTER (WHERE effective_rule_set_version IS NOT NULL), ARRAY[]::int[])
    ) FROM annotated
  ),
  'cohortAliasRows', COALESCE((
    SELECT json_agg(alias_row ORDER BY alias_row->>'alias')
      FROM (
        SELECT json_build_object(
          'alias', cohort.alias,
          'attendanceRows', count(a.attendance_record_id)::int,
          'classifiedRows', count(a.day_classification_id)::int,
          'clientFinalRows', count(a.attendance_record_id) FILTER (WHERE a.client_final)::int,
          'clientFinalRowsWithRuleVersionMismatch', count(a.attendance_record_id) FILTER (
            WHERE a.client_final AND a.effective_rule_set_version IS NOT NULL
              AND a.stored_rule_set_version IS DISTINCT FROM a.effective_rule_set_version
          )::int,
          'ruleVersionMismatchRows', count(a.attendance_record_id) FILTER (
            WHERE a.effective_rule_set_version IS NOT NULL
              AND a.stored_rule_set_version IS DISTINCT FROM a.effective_rule_set_version
          )::int,
          'classifierVersionMismatchRows', count(a.attendance_record_id) FILTER (
            WHERE a.stored_classifier_version IS DISTINCT FROM a.current_classifier_version
          )::int,
          'storedRuleVersions', COALESCE(array_agg(DISTINCT a.stored_rule_set_version ORDER BY a.stored_rule_set_version)
            FILTER (WHERE a.stored_rule_set_version IS NOT NULL), ARRAY[]::int[]),
          'effectiveRuleVersions', COALESCE(array_agg(DISTINCT a.effective_rule_set_version ORDER BY a.effective_rule_set_version)
            FILTER (WHERE a.effective_rule_set_version IS NOT NULL), ARRAY[]::int[]),
          'storedClassifierVersions', COALESCE(array_agg(DISTINCT a.stored_classifier_version ORDER BY a.stored_classifier_version)
            FILTER (WHERE a.stored_classifier_version IS NOT NULL), ARRAY[]::int[]),
          'currentClassifierVersions', COALESCE(array_agg(DISTINCT a.current_classifier_version ORDER BY a.current_classifier_version)
            FILTER (WHERE a.attendance_record_id IS NOT NULL), ARRAY[]::int[])
        ) AS alias_row
        FROM cohort_aliases cohort
        LEFT JOIN annotated a ON a.alias = cohort.alias
        GROUP BY cohort.alias
      ) grouped_aliases
  ), '[]'::json),
  'ruleActivationRefreshRunsSince14Utc', COALESCE((
    SELECT json_agg(json_build_object(
      'status', status,
      'startedAt', started_at,
      'recordCount', record_count,
      'changedCount', changed_count,
      'unchangedCount', unchanged_count,
      'haltedCount', halted_count,
      'lockedSkipped', locked_skipped,
      'clientFinalSkipped', client_final_skipped
    ) ORDER BY started_at)
    FROM classification_run
    WHERE period = '2026-07'
      AND trigger_kind = 'rule_activation'
      AND started_at >= TIMESTAMPTZ '2026-10-13 14:00:00+00'
  ), '[]'::json),
  'julyPayrollRunCount', (
    SELECT count(*)::int
      FROM payroll_run pr
      JOIN accounting_period ap ON ap.id = pr.accounting_period_id
     WHERE ap.year_month = '2026-07'
  ),
  'julyPayslipCount', (
    SELECT count(*)::int
      FROM payslip ps
      JOIN payroll_run pr ON pr.id = ps.payroll_run_id
      JOIN accounting_period ap ON ap.id = pr.accounting_period_id
     WHERE ap.year_month = '2026-07'
  ),
  'departmentLatestCompletedJulyDailySheetCount', (
    SELECT count(DISTINCT ds.id)::int
      FROM daily_sheet ds
      JOIN approval_instance ai
        ON ai.daily_sheet_id = ds.id
       AND ai.legal_entity_id = ds.legal_entity_id
       AND ai.state = 'completed'
     WHERE ds.department_id = '${departmentId}'
       AND ds.sheet_date >= DATE '2026-07-01'
       AND ds.sheet_date < DATE '2026-08-01'
       AND NOT EXISTS (
         SELECT 1 FROM approval_instance newer
          WHERE newer.daily_sheet_id = ds.id
            AND newer.legal_entity_id = ds.legal_entity_id
            AND newer.cycle > ai.cycle
            AND newer.state <> 'superseded'
       )
  )
)::text`

const result = readonlyQuery(query, { name: 'gx-b1-classification-alias-root-cause-readback', config })
if (result.database !== config.expectedDb || !result.result) throw new Error('Classification alias read-back database/result guard failed.')
const parsed = JSON.parse(result.result) as { database: string; cohortAliasRows: unknown[] }
if (parsed.database !== config.expectedDb || parsed.cohortAliasRows.length !== 11) throw new Error('Classification alias read-back returned an unexpected scope.')
const output = {
  ...parsed,
  method: 'readonly guarded SQL; pseudonymous aliases only; no identity IDs emitted',
  sqlEvidence: path.relative(runDir, result.path),
  capturedAt: new Date().toISOString(),
}
const outputPath = path.join(runDir, 'data/gx-b1-classification-alias-root-cause.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
