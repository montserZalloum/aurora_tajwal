import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('AC-1 SQL readback refuses a non-R03 database.')

function readJson(name: string, sql: string): unknown[] {
  const raw = readonlyQuery(sql, { name, config }).result.trim()
  return raw ? JSON.parse(raw) as unknown[] : []
}

const site = `(SELECT id FROM site WHERE code='QA-PHX-R03-S1')`
const cohort = `p.name_ar LIKE 'موظف اختبار QA-E0%'`
const roster = readJson('b-ac1-roster-required', `
  SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.alias), '[]'::json)
  FROM (
    SELECT substring(p.name_ar from '(QA-E0[1-4])') AS alias,
      rp.required_seconds, rp.roster_seconds, rp.breakdown AS roster_day_schedule,
      ARRAY(
        SELECT (day->>'date')::date::text
        FROM jsonb_array_elements(rp.breakdown) AS day
        WHERE (day->>'roster_seconds')::int > 0
          AND NOT EXISTS (
            SELECT 1 FROM attendance_record ar
            WHERE ar.person_id=p.id AND ar.site_id=${site}
              AND ar.entry_date=(day->>'date')::date
          )
        ORDER BY (day->>'date')::date
      ) AS missing_scheduled_dates
    FROM employment_contract ec
    JOIN person p ON p.id=ec.person_id
    JOIN rostering_projection rp ON rp.employment_contract_id=ec.id
      AND rp.period='2026-07' AND rp.face='payroll'
    WHERE ec.site_id=${site} AND ec.is_primary=true AND ec.status='active' AND ${cohort}
  ) x
`)

const attendance = readJson('b-ac1-attendance-classification', `
  WITH per AS (
    SELECT substring(p.name_ar from '(QA-E0[1-4])') AS alias,
      COUNT(ar.id) AS attendance_days,
      COALESCE(SUM(ar.device_seconds),0) AS device_seconds,
      COALESCE(SUM(ar.payable_seconds),0) AS payable_seconds,
      COUNT(*) FILTER (WHERE ar.manual_in_at IS NOT NULL OR ar.manual_out_at IS NOT NULL) AS manual_correction_days,
      COALESCE(SUM(dc.basic_seconds),0) AS basic_seconds,
      COALESCE(SUM(dc.authorised_overtime_seconds),0) AS authorised_overtime_seconds,
      COALESCE(SUM(dc.unauthorised_overtime_seconds),0) AS unauthorised_overtime_seconds,
      COALESCE(SUM(dc.rest_day_seconds),0) AS rest_day_seconds,
      COALESCE(SUM(dc.holiday_seconds),0) AS holiday_seconds,
      COALESCE(SUM(dc.ph_allowance_seconds),0) AS ph_allowance_seconds,
      COUNT(dc.id) AS classified_days,
      ARRAY_AGG(ar.entry_date::text ORDER BY ar.entry_date) FILTER (WHERE ar.out_of_roster AND ar.out_of_roster_accepted_by IS NOT NULL) AS accepted_out_of_roster_dates
    FROM person p
    LEFT JOIN attendance_record ar ON ar.person_id=p.id AND ar.site_id=${site}
      AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
    WHERE ${cohort}
    GROUP BY p.id,p.name_ar
  )
  SELECT COALESCE(json_agg(to_jsonb(per) ORDER BY alias), '[]'::json) FROM per
`)

const pairings = readJson('b-ac1-pairings', `
  WITH per AS (
    SELECT substring(p.name_ar from '(QA-E0[1-4])') AS alias,
      COUNT(*) FILTER (WHERE pp.superseded_by_pair_id IS NULL) AS active_pairs,
      COUNT(*) FILTER (WHERE pp.superseded_by_pair_id IS NULL AND pp.crosses_midnight) AS overnight_pairs,
      COUNT(*) FILTER (WHERE pp.superseded_by_pair_id IS NULL AND pp.pairing_method='manual') AS manual_pairs,
      ARRAY_AGG(json_build_object('date',pp.entry_date,'hours',round(pp.duration_seconds::numeric/3600,4),'overnight',pp.crosses_midnight,'method',pp.pairing_method) ORDER BY pp.entry_date)
        FILTER (WHERE pp.superseded_by_pair_id IS NULL) AS pair_days
    FROM person p
    LEFT JOIN punch_pair pp ON pp.person_id=p.id AND pp.entry_date >= DATE '2026-07-01' AND pp.entry_date < DATE '2026-08-01'
      AND pp.employment_contract_id IN (SELECT ec.id FROM employment_contract ec WHERE ec.person_id=p.id AND ec.site_id=${site})
    WHERE ${cohort}
    GROUP BY p.id,p.name_ar
  )
  SELECT COALESCE(json_agg(to_jsonb(per) ORDER BY alias), '[]'::json) FROM per
`)

const unmatched = readJson('b-ac1-unmatched-events', `
  SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.alias), '[]'::json)
  FROM (
    SELECT substring(p.name_ar from '(QA-E0[1-4])') AS alias,
      COUNT(e.id) AS unmatched_kept_events,
      ARRAY_AGG(json_build_object('event_date',e.entry_date_provisional,'state',e.punch_state,'source_row',e.source_row_no) ORDER BY e.entry_date_provisional,e.source_row_no) AS unmatched_events
    FROM punch_event e JOIN person p ON p.id=e.person_id
    WHERE e.import_batch_id='01M3SBNY80F3HKD9SS5TA17RH7' AND e.cleaning_state='kept'
      AND NOT EXISTS (SELECT 1 FROM punch_pair pp WHERE pp.in_event_id=e.id OR pp.out_event_id=e.id)
      AND ${cohort}
    GROUP BY p.name_ar
  ) x
`)

const queues = readJson('b-ac1-open-queues', `
  SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.alias,x.kind,x.date), '[]'::json)
  FROM (
    SELECT substring(p.name_ar from '(QA-E0[1-4])') AS alias,q.id,q.kind,q.status,
      COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date') AS date,
      q.blocks_close
    FROM review_queue_item q
    LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
    JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
    WHERE q.site_id=${site} AND q.status <> 'resolved' AND ${cohort}
  ) x
`)

const result = {
  database: config.expectedDb,
  period: '2026-07',
  source: 'guarded read-only SQL; no business state changed',
  importBatchId: '01M3SBNY80F3HKD9SS5TA17RH7',
  employees: roster.map((r: any) => {
    const a: any = attendance.find((x: any) => x.alias === r.alias) ?? {}
    const p: any = pairings.find((x: any) => x.alias === r.alias) ?? {}
    const u: any = unmatched.find((x: any) => x.alias === r.alias) ?? { unmatched_kept_events: 0, unmatched_events: [] }
    return {
      alias: r.alias,
      rosteredHours: Number(r.roster_seconds) / 3600,
      requiredHours: Number(r.required_seconds) / 3600,
      rosterDaySchedule: r.roster_day_schedule ?? [],
      missingScheduledDates: r.missing_scheduled_dates ?? [],
      attendanceDays: Number(a.attendance_days ?? 0),
      deviceWorkedHoursExact: Number(a.device_seconds ?? 0) / 3600,
      payableWorkedHours: Number(a.payable_seconds ?? 0) / 3600,
      pairings: Number(p.active_pairs ?? 0),
      overnightPairings: Number(p.overnight_pairs ?? 0),
      manualPairings: Number(p.manual_pairs ?? 0),
      pairDays: p.pair_days ?? [],
      manualCorrectionDays: Number(a.manual_correction_days ?? 0),
      classificationsHours: {
        basic: Number(a.basic_seconds ?? 0) / 3600,
        authorisedOvertime: Number(a.authorised_overtime_seconds ?? 0) / 3600,
        unauthorisedOvertime: Number(a.unauthorised_overtime_seconds ?? 0) / 3600,
        restDay: Number(a.rest_day_seconds ?? 0) / 3600,
        publicHoliday: Number(a.holiday_seconds ?? 0) / 3600,
        phAllowance: Number(a.ph_allowance_seconds ?? 0) / 3600,
      },
      acceptedOutOfRosterDates: a.accepted_out_of_roster_dates ?? [],
      unmatchedKeptEvents: Number(u.unmatched_kept_events ?? 0),
      unmatchedEvents: u.unmatched_events ?? [],
      openQueueItems: queues.filter((q: any) => q.alias === r.alias),
    }
  }),
  readOnlyQueryCount: 5,
}
writeFileSync(`${runDir}/data/ac1-sql-readback.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
