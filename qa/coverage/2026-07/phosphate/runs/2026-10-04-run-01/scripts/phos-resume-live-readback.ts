import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|a|a['row']==x['salary_row']||a['dowam_sheet_row']==x['salary_row']};{alias:x['alias'],name:y['name']}})`
const people = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Array<{ alias: string; name: string }>
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const cohort = people.map(({ alias: personAlias, name }) => `(${q(personAlias)}, ${q(name)})`).join(', ')
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Resume readback refuses a non-Phosphate QA database.')

const sql = `WITH cohort(alias, name_ar) AS (VALUES ${cohort}),
leave_rows AS (
  SELECT COALESCE(json_agg(json_build_object(
    'alias', c.alias, 'leaveType', lt.code, 'from', lr.from_date::text, 'to', lr.to_date::text,
    'status', lr.status,
    'payPercentages', COALESCE((SELECT json_agg(value->>'pay_percentage' ORDER BY ordinality)
      FROM jsonb_array_elements(COALESCE(lr.tier_applied, '[]'::jsonb)) WITH ORDINALITY AS tiers(value, ordinality)), '[]'::json),
    'cappedAtBalance', lr.capped_at_balance
  ) ORDER BY c.alias, lr.from_date, lt.code), '[]'::json) AS rows
  FROM leave_request lr JOIN person p ON p.id = lr.person_id JOIN cohort c ON c.name_ar = p.name_ar
  JOIN leave_type lt ON lt.id = lr.leave_type_id
  WHERE lr.from_date >= DATE '2026-07-01' AND lr.from_date < DATE '2026-08-01'
),
leave_type_rows AS (
  SELECT COALESCE(json_agg(json_build_object('typeCode', t.code, 'activeTierCount', t.active_tier_count,
    'tiers', t.tiers) ORDER BY t.code), '[]'::json) AS rows
  FROM (
    SELECT lt.code, count(lti.sequence)::integer AS active_tier_count,
      COALESCE(json_agg(json_build_object('sequence', lti.sequence, 'fromDay', lti.from_day,
        'toDay', lti.to_day, 'percentage', lti.pay_percentage::text, 'condition', lti.condition_kind,
        'evidenceRequired', lti.condition_evidence_required) ORDER BY lti.sequence)
        FILTER (WHERE lti.sequence IS NOT NULL), '[]'::json) AS tiers
    FROM leave_type lt LEFT JOIN leave_tier lti ON lti.leave_type_id = lt.id AND lti.archived_at IS NULL
    WHERE lt.code IN ('ANNUAL', 'SICK') AND lt.archived_at IS NULL
    GROUP BY lt.code
  ) t
),
advance_rows AS (
  SELECT COALESCE(json_agg(json_build_object(
    'alias', c.alias, 'requestedAmount', to_char(a.requested_amount, 'FM999999999999990.0000'),
    'approvedAmount', CASE WHEN a.approved_amount IS NULL THEN NULL ELSE to_char(a.approved_amount, 'FM999999999999990.0000') END,
    'issueDate', a.issue_date::text, 'firstDuePeriod', a.first_due_period::text,
    'installmentMode', a.instalment_mode, 'installmentCount', a.instalment_count,
    'status', a.status, 'voucherRecorded', (a.voucher_no IS NOT NULL AND a.voucher_no <> ''),
    'disbursed', (a.disbursed_at IS NOT NULL),
    'installments', COALESCE((SELECT json_agg(json_build_object(
      'duePeriod', ai.due_period::text, 'amount', to_char(ai.amount, 'FM999999999999990.0000'),
      'posted', (ai.posted_payslip_line_id IS NOT NULL)
    ) ORDER BY ai.sequence) FROM advance_installment ai WHERE ai.advance_id = a.id), '[]'::json)
  ) ORDER BY c.alias, a.created_at), '[]'::json) AS rows
  FROM advance a JOIN person p ON p.id = a.person_id JOIN cohort c ON c.name_ar = p.name_ar
),
rest_targets(alias, entry_date) AS (VALUES
  ('E18', DATE '2026-07-06'), ('E18', DATE '2026-07-07'),
  ('E18', DATE '2026-07-20'), ('E18', DATE '2026-07-21')
),
rest_target_rows AS (
  SELECT COALESCE(json_agg(json_build_object('alias', r.alias, 'date', r.entry_date::text, 'records', r.records)
    ORDER BY r.alias, r.entry_date), '[]'::json) AS rows
  FROM (
    SELECT d.alias, d.entry_date,
      COALESCE(json_agg(json_build_object(
        'outOfRoster', ar.out_of_roster, 'accepted', (ar.out_of_roster_accepted_by IS NOT NULL),
        'acceptedAtSet', (ar.out_of_roster_accepted_at IS NOT NULL), 'payableSeconds', ar.payable_seconds,
        'source', ar.source_flag
      ) ORDER BY ar.id) FILTER (WHERE ar.id IS NOT NULL), '[]'::json) AS records
    FROM rest_targets d JOIN cohort c ON c.alias = d.alias JOIN person p ON p.name_ar = c.name_ar
    LEFT JOIN attendance_record ar ON ar.person_id = p.id AND ar.entry_date = d.entry_date
    GROUP BY d.alias, d.entry_date
  ) r
),
accepted_rows AS (
  SELECT COALESCE(json_agg(json_build_object(
    'alias', c.alias, 'date', ar.entry_date::text, 'payableSeconds', ar.payable_seconds,
    'source', ar.source_flag
  ) ORDER BY c.alias, ar.entry_date), '[]'::json) AS rows
  FROM attendance_record ar JOIN person p ON p.id = ar.person_id JOIN cohort c ON c.name_ar = p.name_ar
  WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
    AND ar.out_of_roster_accepted_by IS NOT NULL
),
out_of_roster_candidates AS (
  SELECT COALESCE(json_agg(json_build_object(
    'alias', c.alias, 'date', ar.entry_date::text, 'deviceSeconds', ar.device_seconds,
    'payableSeconds', ar.payable_seconds, 'source', ar.source_flag,
    'accepted', (ar.out_of_roster_accepted_by IS NOT NULL)
  ) ORDER BY c.alias, ar.entry_date), '[]'::json) AS rows
  FROM attendance_record ar JOIN person p ON p.id = ar.person_id JOIN cohort c ON c.name_ar = p.name_ar
  WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
    AND ar.out_of_roster = true
)
SELECT json_build_object('leaves', leave_rows.rows, 'leaveTypes', leave_type_rows.rows,
  'advances', advance_rows.rows, 'restDayTargets', rest_target_rows.rows,
  'acceptedOutOfRoster', accepted_rows.rows, 'outOfRosterCandidates', out_of_roster_candidates.rows)::text
FROM leave_rows, leave_type_rows, advance_rows, rest_target_rows, accepted_rows, out_of_roster_candidates`

const result = readonlyQuery(sql, { name: 'phos-resume-live-readback', config }).result.trim()
const rows = JSON.parse(result || '{}') as {
  leaves?: Array<Record<string, unknown>>
  leaveTypes?: Array<Record<string, unknown>>
  advances?: Array<Record<string, unknown>>
  restDayTargets?: Array<Record<string, unknown>>
  acceptedOutOfRoster?: Array<Record<string, unknown>>
  outOfRosterCandidates?: Array<Record<string, unknown>>
}
const safe = { capturedAt: new Date().toISOString(), source: 'single guarded read-only database readback after stack restart; alias-only output', ...rows }
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
mkdirSync(`${runDir}/system`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/resume-live-readback.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
writeFileSync(`${runDir}/system/leaves.json`, `${JSON.stringify({ period: '2026-07', rows: safe.leaves ?? [], source: 'read-only live leave_request/tier readback after stack restart' }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({
  capturedAt: safe.capturedAt,
  leaveCount: safe.leaves?.length ?? 0,
  leaveTypes: safe.leaveTypes ?? [],
  advances: safe.advances ?? [],
  restDayTargets: safe.restDayTargets ?? [],
  acceptedOutOfRosterCount: safe.acceptedOutOfRoster?.length ?? 0,
  acceptedOutOfRoster: safe.acceptedOutOfRoster ?? [],
  outOfRosterCandidates: safe.outOfRosterCandidates ?? [],
}) + '\n')
