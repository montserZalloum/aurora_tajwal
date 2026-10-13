import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607_r2' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon r2 roster-deviation readback requires the guarded r2 DB and 3570/4743 stack.')
}

const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const aliasByJob = new Map(registered.map(row => [row.jobNumber, row.alias]))
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'site', (SELECT id FROM site WHERE name_ar='تضامن' ORDER BY id LIMIT 1),
    'rows', COALESCE((
      SELECT json_agg(json_build_object(
        'id', q.id,
        'status', q.status,
        'period', q.period,
        'person_name_ar', p.name_ar,
        'job_number', p.master_job_number,
        'employment_contract_id', c.id,
        'attendance_type', c.attendance_type,
        'evidence', q.evidence,
        'resolution_kind', q.resolution_kind,
        'resolved_by', q.resolved_by,
        'resolved_at', q.resolved_at,
        'pattern_code', pattern.code,
        'pattern_name_ar', pattern.name_ar,
        'pattern_day_count', pattern.day_count,
        'pattern_hours', pattern.seconds / 3600.0,
        'attendance_record_count', COALESCE(attendance.record_count, 0),
        'attendance_days', COALESCE(attendance.days, '[]'::json),
        'device_seconds_current', COALESCE(attendance.device_seconds, 0),
        'payable_seconds_current', COALESCE(attendance.payable_seconds, 0),
        'pair_count_current', COALESCE(attendance.pair_count, 0)
      ) ORDER BY q.period, p.master_job_number, q.status, q.id)
      FROM review_queue_item q
      LEFT JOIN person p ON p.id=q.person_id
      LEFT JOIN employment_contract c ON c.id=q.subject_ref->>'employment_contract_id'
      LEFT JOIN LATERAL (
        SELECT rp.code, rp.name_ar, count(pd.date)::int AS day_count, sum(pd.seconds)::bigint AS seconds
        FROM pattern_assignment pa
        JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
        JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
        WHERE pa.employment_contract_id=c.id
          AND pd.date >= to_date(q.period || '-01', 'YYYY-MM-DD')
          AND pd.date < (to_date(q.period || '-01', 'YYYY-MM-DD') + interval '1 month')::date
          AND pa.valid_from < (to_date(q.period || '-01', 'YYYY-MM-DD') + interval '1 month')::date
          AND (pa.valid_to IS NULL OR pa.valid_to > to_date(q.period || '-01', 'YYYY-MM-DD'))
          AND rp.period_start < (to_date(q.period || '-01', 'YYYY-MM-DD') + interval '1 month')::date
          AND rp.period_end >= to_date(q.period || '-01', 'YYYY-MM-DD')
        GROUP BY rp.id, rp.code, rp.name_ar
        ORDER BY rp.code
        LIMIT 1
      ) pattern ON true
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS record_count,
          COALESCE(sum(ar.device_seconds),0)::bigint AS device_seconds,
          COALESCE(sum(ar.payable_seconds),0)::bigint AS payable_seconds,
          count(ar.punch_pair_id)::int AS pair_count,
          json_agg(json_build_object(
            'date', ar.entry_date,
            'device_seconds', ar.device_seconds,
            'payable_seconds', ar.payable_seconds,
            'out_of_roster', ar.out_of_roster,
            'punch_pair_id', ar.punch_pair_id
          ) ORDER BY ar.entry_date) AS days
        FROM attendance_record ar
        WHERE ar.person_id=q.person_id
          AND ar.employment_contract_id=c.id
          AND ar.entry_date >= to_date(q.period || '-01', 'YYYY-MM-DD')
          AND ar.entry_date < (to_date(q.period || '-01', 'YYYY-MM-DD') + interval '1 month')::date
      ) attendance ON true
      WHERE q.kind='roster_mismatch'
        AND q.site_id=(SELECT id FROM site WHERE name_ar='تضامن' ORDER BY id LIMIT 1)
    ), '[]'::json)
  )::text
`, { name: 'tadamon-r2-roster-deviation-readback', config }).result.trim()

const result = JSON.parse(raw) as { database: string; site: string; rows: Array<Record<string, unknown>> }
if (result.database !== config.expectedDb) throw new HarnessError('DATABASE', 'Tadamon r2 roster readback database identity mismatch.')
const rows = result.rows.map(row => ({ ...row, alias: aliasByJob.get(String(row.job_number)) ?? null }))
const byStatusPeriod = new Map<string, number>()
for (const row of rows) {
  const key = `${String(row.status)}|${String(row.period)}`
  byStatusPeriod.set(key, (byStatusPeriod.get(key) ?? 0) + 1)
}
const report = {
  database: result.database,
  site: result.site,
  rowCount: rows.length,
  byStatusPeriod: [...byStatusPeriod.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, count]) => {
    const [status, period] = key.split('|')
    return { status, period, count }
  }),
  rows,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-r2-t7-roster-deviation-readback.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, rowCount: report.rowCount, byStatusPeriod: report.byStatusPeriod })}\n`)
