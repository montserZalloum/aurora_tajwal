import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};{alias:x['alias'],name:y&&y['name']}})`
const cohort = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Array<{ alias: string; name?: string }>
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate' || !cohort.find((row) => row.alias === 'E12')?.name) throw new Error('July 30 approval audit requires the guarded Phosphate cohort.')
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const cohortValues = cohort.map((row) => `(${q(row.alias)}, ${q(row.name ?? '')})`).join(', ')

const sql = `WITH cohort(alias, name_ar) AS (VALUES ${cohortValues}), target_person AS (
  SELECT p.id FROM person p JOIN cohort c ON c.name_ar = p.name_ar WHERE c.alias = 'E12'
), target_sheets AS (
  SELECT DISTINCT ds.id, ds.department_id, ds.sheet_date, ds.status
  FROM attendance_record ar
  JOIN target_person p ON p.id = ar.person_id
  JOIN daily_sheet ds ON ds.department_id = ar.department_id AND ds.sheet_date = ar.entry_date
  WHERE ar.entry_date = DATE '2026-07-30'
), auth AS (
  SELECT oa.*, c.alias FROM overtime_authorization oa
  JOIN target_sheets ds ON oa.department_id = ds.department_id
    AND oa.from_date = ds.sheet_date AND oa.to_date = ds.sheet_date
  JOIN person p ON oa.scope_kind = 'person_day' AND oa.scope_ref = p.id
  JOIN cohort c ON c.name_ar = p.name_ar
)
SELECT json_build_object(
  'alias', 'E12', 'date', '2026-07-30',
  'sheets', (SELECT COALESCE(json_agg(json_build_object(
    'status', ds.status, 'sheetDate', ds.sheet_date::text
  )), '[]'::json) FROM target_sheets ds),
  'approvalCycles', (SELECT COALESCE(json_agg(json_build_object(
    'cycle', ai.cycle, 'state', ai.state, 'startedAt', ai.started_at,
    'completedAt', ai.completed_at, 'currentStationKind', station.station_kind
  ) ORDER BY ai.cycle), '[]'::json)
    FROM target_sheets ds
    JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
    LEFT JOIN approval_station station ON station.id = ai.current_station_id),
  'approvalEvents', (SELECT COALESCE(json_agg(json_build_object(
    'cycle', ev.cycle, 'eventType', ev.event_type, 'source', ev.source,
    'eventAt', ev.created_at, 'reason', ev.details->>'reason_ar',
    'changedRowCount', CASE WHEN jsonb_typeof(ev.details->'rows') = 'array'
      THEN jsonb_array_length(ev.details->'rows') ELSE 0 END,
    'actorMatchesSameDayCohortOtAuthorizer', EXISTS (
      SELECT 1 FROM auth oa WHERE oa.authorised_by = ev.actor_id
    )
  ) ORDER BY ev.created_at), '[]'::json)
    FROM target_sheets ds
    JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
    JOIN approval_instance_event ev ON ev.instance_id = ai.id),
  'approvalActions', (SELECT COALESCE(json_agg(json_build_object(
    'cycle', ai.cycle, 'decision', aa.decision, 'actionAt', aa.at,
    'stationKind', station.station_kind,
    'actorMatchesSameDayCohortOtAuthorizer', EXISTS (
      SELECT 1 FROM auth oa WHERE oa.authorised_by = aa.actor_id
    )
  ) ORDER BY aa.at), '[]'::json)
    FROM target_sheets ds
    JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
    JOIN approval_action aa ON aa.instance_id = ai.id
    LEFT JOIN approval_station station ON station.id = aa.station_id),
  'overtimeAuthorizations', (SELECT COALESCE(json_agg(json_build_object(
    'alias', oa.alias, 'scope', oa.scope_kind, 'from', oa.from_date::text, 'to', oa.to_date::text,
    'hoursCeiling', oa.hours_ceiling::text, 'status', oa.status,
    'createdAt', oa.created_at, 'authorizedAt', oa.authorised_at
  ) ORDER BY oa.created_at), '[]'::json) FROM auth oa),
  'sameDayQueueItems', (SELECT COALESCE(json_agg(json_build_object(
    'kind', q.kind, 'status', q.status, 'resolution', q.resolution_kind,
    'createdAt', q.created_at, 'resolvedAt', q.resolved_at
  ) ORDER BY q.created_at), '[]'::json)
    FROM review_queue_item q
    JOIN employment_contract ec ON ec.id = q.subject_ref->>'employment_contract_id'
    JOIN person p ON p.id = ec.person_id
    JOIN cohort c ON c.name_ar = p.name_ar
    WHERE q.subject_ref->>'entry_date' = '2026-07-30')
)::text`

const result = readonlyQuery(sql, { name: 'phos-jul30-approval-audit', config }).result.trim()
const safe = JSON.parse(result || '{}')
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/jul30-approval-audit.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(safe)}\n`)
