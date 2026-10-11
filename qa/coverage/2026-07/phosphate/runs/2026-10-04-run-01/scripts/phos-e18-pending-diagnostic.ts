import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.ts'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.ts'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string>
const e18Name = nameByAlias.E18
if (!e18Name) throw new Error('E18 is not in the selected UI cohort.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const aliasCase = Object.entries(nameByAlias).map(([alias, name]) => `WHEN ${quote(name)} THEN ${quote(alias)}`).join(' ')

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E18 diagnostic refuses non-Phosphate QA DB.')

const sql = `WITH target_person AS (
  SELECT id FROM person WHERE name_ar = ${quote(e18Name)}
), target_dates AS (
  SELECT unnest(ARRAY[DATE '2026-07-01', DATE '2026-07-02', DATE '2026-07-03', DATE '2026-07-11', DATE '2026-07-12', DATE '2026-07-13', DATE '2026-07-28', DATE '2026-07-29', DATE '2026-07-30']) AS d
), raw AS (
  SELECT pe.*,
         (pe.punched_at AT TIME ZONE 'Asia/Amman')::date AS local_date
    FROM punch_event pe
    JOIN target_person tp ON tp.id = pe.person_id
   WHERE (pe.punched_at AT TIME ZONE 'Asia/Amman')::date IN (SELECT d FROM target_dates)
), pairs AS (
  SELECT DISTINCT pp.*,
         ie.source_row_no AS in_source_row_no,
         oe.source_row_no AS out_source_row_no,
         oe.resolution_status AS out_resolution_status,
         oe.resolution_reason AS out_resolution_reason,
         oe.entry_date_provisional AS out_entry_date_provisional,
         pp.created_at AS pair_created_at,
         CASE WHEN ie.id IS NULL OR oe.id IS NULL THEN false ELSE ie.raw_badge = oe.raw_badge END AS same_raw_badge,
         CASE WHEN ie.id IS NULL OR oe.id IS NULL THEN false ELSE ie.device_serial = oe.device_serial END AS same_device,
         CASE WHEN oe.id IS NULL THEN 'no_event'
              WHEN oe.person_id IS NULL THEN 'unresolved'
              ELSE COALESCE((SELECT CASE op.name_ar ${aliasCase} ELSE 'outside_cohort' END FROM person op WHERE op.id=oe.person_id),'unresolved')
          END AS out_alias,
         CASE WHEN ie.person_id IN (SELECT id FROM target_person) THEN true ELSE false END AS in_is_e18,
         CASE WHEN oe.person_id IN (SELECT id FROM target_person) THEN true ELSE false END AS out_is_e18,
         (pp.person_id IN (SELECT id FROM target_person)) AS pair_is_attributed_to_e18
    FROM punch_pair pp
    LEFT JOIN punch_event ie ON ie.id = pp.in_event_id
    LEFT JOIN punch_event oe ON oe.id = pp.out_event_id
   WHERE pp.person_id IN (SELECT id FROM target_person)
      OR ie.id IN (SELECT id FROM raw)
      OR oe.id IN (SELECT id FROM raw)
      OR pp.entry_date IN (SELECT d FROM target_dates)
         AND (pp.in_at AT TIME ZONE 'Asia/Amman')::date IN (SELECT d FROM target_dates)
         AND (ie.person_id IN (SELECT id FROM target_person) OR oe.person_id IN (SELECT id FROM target_person))
), attendance AS (
  SELECT ar.* FROM attendance_record ar JOIN target_person tp ON tp.id = ar.person_id
   WHERE ar.entry_date IN (SELECT d FROM target_dates)
), queues AS (
  SELECT q.*, pe.source_row_no, pe.punch_state,
         (pe.punched_at AT TIME ZONE 'Asia/Amman')::date AS local_date,
         to_char(pe.punched_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS local_time
    FROM review_queue_item q
    LEFT JOIN punch_event pe ON pe.id = q.subject_ref->>'punch_event_id'
    JOIN target_person tp ON tp.id = COALESCE(pe.person_id, q.person_id)
   WHERE q.status <> 'resolved'
     AND q.kind IN ('unpaired_punch','orphan_out','punch_state_breach','attribution_ambiguous')
     AND (
       (pe.entry_date_provisional IN (SELECT d FROM target_dates))
       OR ((q.subject_ref->>'entry_date')::date IN (SELECT d FROM target_dates))
       OR (pe.punched_at IS NOT NULL AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date IN (SELECT d FROM target_dates))
     )
), payload AS (
  SELECT json_build_object(
    'database', current_database(),
    'targetPersonCount', (SELECT count(*) FROM target_person),
    'punches', COALESCE((SELECT json_agg(json_build_object(
      'alias','E18','sourceRowNo',r.source_row_no,
      'localDate',to_char(r.local_date,'YYYY-MM-DD'),
      'entryDateProvisional',to_char(r.entry_date_provisional,'YYYY-MM-DD'),
      'localTime',to_char(r.punched_at AT TIME ZONE 'Asia/Amman','HH24:MI:SS'),
      'state',r.punch_state,'resolutionStatus',r.resolution_status,'cleaningState',r.cleaning_state,
      'hasActivePair',EXISTS(SELECT 1 FROM pairs pp WHERE (pp.in_event_id=r.id OR pp.out_event_id=r.id) AND pp.superseded_by_pair_id IS NULL),
      'pairLinks',COALESCE((SELECT json_agg(json_build_object(
        'entryDate',to_char(pp.entry_date,'YYYY-MM-DD'),
        'inLocalDate',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD'),
        'inLocalTime',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','HH24:MI'),
        'outLocalDate',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD'),
        'outLocalTime',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','HH24:MI'),
        'inSourceRowNo',pp.in_source_row_no,'outSourceRowNo',pp.out_source_row_no,
        'outAlias',pp.out_alias,'outResolutionStatus',pp.out_resolution_status,'sameRawBadge',pp.same_raw_badge,
        'outResolutionReason',pp.out_resolution_reason,'outEntryDateProvisional',to_char(pp.out_entry_date_provisional,'YYYY-MM-DD'),
        'sameDevice',pp.same_device,'pairCreatedAt',pp.pair_created_at,
        'inIsE18',pp.in_is_e18,'outIsE18',pp.out_is_e18,
        'pairIsAttributedToE18',pp.pair_is_attributed_to_e18,
        'hasEmploymentContract',pp.employment_contract_id IS NOT NULL,
        'pairingMethod',pp.pairing_method,'origin',pp.origin,
        'superseded',pp.superseded_by_pair_id IS NOT NULL,'held',pp.held_by_item_id IS NOT NULL,
        'durationSeconds',pp.duration_seconds
      )) FROM pairs pp WHERE (pp.in_event_id=r.id OR pp.out_event_id=r.id)), '[]'::json)
    ) ORDER BY r.local_date,r.punched_at) FROM raw r),'[]'::json),
    'pairsInTargetWindows', COALESCE((SELECT json_agg(json_build_object(
      'entryDate',to_char(pp.entry_date,'YYYY-MM-DD'),
      'inLocalDate',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD'),
      'inLocalTime',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','HH24:MI'),
      'outLocalDate',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD'),
      'outLocalTime',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','HH24:MI'),
      'inSourceRowNo',pp.in_source_row_no,'outSourceRowNo',pp.out_source_row_no,
      'outAlias',pp.out_alias,'outResolutionStatus',pp.out_resolution_status,'sameRawBadge',pp.same_raw_badge,
      'outResolutionReason',pp.out_resolution_reason,'outEntryDateProvisional',to_char(pp.out_entry_date_provisional,'YYYY-MM-DD'),
      'sameDevice',pp.same_device,'pairCreatedAt',pp.pair_created_at,
      'inIsE18',pp.in_is_e18,'outIsE18',pp.out_is_e18,
      'pairIsAttributedToE18',pp.pair_is_attributed_to_e18,
      'hasEmploymentContract',pp.employment_contract_id IS NOT NULL,
      'pairingMethod',pp.pairing_method,'origin',pp.origin,
      'superseded',pp.superseded_by_pair_id IS NOT NULL,'held',pp.held_by_item_id IS NOT NULL,
      'durationSeconds',pp.duration_seconds
    ) ORDER BY pp.entry_date,pp.in_at) FROM pairs pp),'[]'::json),
    'attendance', COALESCE((SELECT json_agg(json_build_object(
      'alias','E18','date',to_char(a.entry_date,'YYYY-MM-DD'),
      'deviceSeconds',a.device_seconds,'payableSeconds',a.payable_seconds,
      'sourceFlag',a.source_flag,'outOfRoster',a.out_of_roster,
      'hasLinkedPair',a.punch_pair_id IS NOT NULL,'hasManualTimes',a.manual_in_at IS NOT NULL
    ) ORDER BY a.entry_date) FROM attendance a),'[]'::json),
    'classifications', COALESCE((SELECT json_agg(json_build_object(
      'alias','E18','date',to_char(dc.entry_date,'YYYY-MM-DD'),
      'rosterDayKind',dc.roster_day_kind,'actualSeconds',dc.actual_seconds,
      'basicSeconds',dc.basic_seconds,'overtimeSeconds',dc.overtime_seconds,
      'restDaySeconds',dc.rest_day_seconds,'holidaySeconds',dc.holiday_seconds,
      'computedAt',dc.computed_at
    ) ORDER BY dc.entry_date) FROM day_classification dc JOIN attendance ar2 ON ar2.id = dc.attendance_record_id),'[]'::json),
    'openPresenceHolds', COALESCE((SELECT json_agg(json_build_object(
      'kind',q.kind,'status',q.status,'sourceRowNo',q.source_row_no,
      'punchState',q.punch_state,'date',to_char(q.local_date,'YYYY-MM-DD'),
      'time',q.local_time,'detectedAt',q.detected_at,
      'createdAt',q.created_at,'updatedAt',q.updated_at,
      'subjectEntryDate',q.subject_ref->>'entry_date',
      'evidenceHasFields',q.evidence <> '{}'::jsonb
    ) ORDER BY q.local_date,q.local_time,q.kind) FROM queues q),'[]'::json),
    'segmentCutover', (SELECT to_char(segments_required_from,'YYYY-MM-DD') FROM attendance_segment_cutover WHERE id = true)
  ) AS result
  FROM (SELECT 1) AS seed
)
SELECT result::text FROM payload;`

let output: string
try {
  output = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-phosphate-e18-pending-diagnostic' })
} catch (error) {
  const diagnostic = spawnSync('psql', ['-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '--dbname', 'tajwal_qa_phosphate', '--command', `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`], { encoding: 'utf8', env: process.env })
  const detail = Object.values(nameByAlias).reduce(
    (text, name) => text.replaceAll(name, '[masked employee name]'),
    diagnostic.stderr ?? '',
  )
  process.stderr.write(detail)
  throw error
}
const lines = output.split(/\r?\n/).filter(Boolean)
if (lines[0] !== config.expectedDb) throw new Error('E18 diagnostic connected to an unexpected database.')
const result = JSON.parse(lines[1] ?? '{}') as Record<string, unknown>
if (result.database !== config.expectedDb || result.targetPersonCount !== 1) throw new Error('E18 diagnostic expected exactly one masked cohort identity on the QA database.')
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/e18-pending-diagnostic.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
