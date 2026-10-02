import type { Tx } from '../../platform/db/tx.js'
import {
  summarizeCrossContractIntervals,
  summarizeCrossDateContractIntervals,
  type AttendanceInterval,
} from './cross-contract-overlap.js'
import { effectiveSegmentPredicateForDay } from './segments/effective-segments.js'

export type LiveAttendanceIntervalRow = {
  entry_date: string
  entry_date_label: string
  employment_contract_id: string
  attendance_record_id: string
  site_id: string
  site_name_ar: string | null
  job_title_name_ar: string | null
  person_name_ar: string | null
  job_no: string | null
  payable_seconds: number
  times_unknown: boolean
  period_is_mutable: boolean
  intervals: AttendanceInterval[]
}

export type LiveCrossContractOverlap = {
  person_id: string
  entry_date: string
  entry_date_label: string
  person_name_ar: string | null
  job_no: string | null
  has_positive_overlap: boolean
  same_date_overlap_seconds: number
  cross_date_overlap_seconds: number
  overlap_seconds: number
  interval_union_seconds: number
  cross_date_overlap_dates: string[]
  subject_rows: LiveAttendanceIntervalRow[]
  contributions: LiveAttendanceIntervalRow[]
  employment_contract_ids: string[]
  attendance_record_ids: string[]
  contract_labels_ar: string[]
}

export function liveCrossContractOverlapEvidence(live: LiveCrossContractOverlap): Record<string, unknown> {
  const summedContractSeconds = live.subject_rows.reduce(
    (sum, row) => sum + Number(row.payable_seconds),
    0,
  )
  const allSubjectRowsTimed = live.subject_rows.every(
    (row) => !row.times_unknown && row.intervals.length > 0,
  )
  return {
    summed_contract_seconds: summedContractSeconds,
    interval_union_seconds: allSubjectRowsTimed ? live.interval_union_seconds : null,
    overlap_seconds: live.overlap_seconds,
    same_date_overlap_seconds: live.same_date_overlap_seconds,
    cross_date_overlap_seconds: live.cross_date_overlap_seconds,
    cross_date_overlap_dates: live.cross_date_overlap_dates,
    contributions: live.contributions.map((row) => ({
      attendance_record_id: row.attendance_record_id,
      employment_contract_id: row.employment_contract_id,
      site_id: row.site_id,
      site_name_ar: row.site_name_ar,
      job_title_name_ar: row.job_title_name_ar,
      payable_seconds: Number(row.payable_seconds),
      actual_seconds: Number(row.payable_seconds),
      entry_date: row.entry_date,
      in_at: row.intervals.length === 1 ? row.intervals[0]?.in_at : null,
      out_at: row.intervals.length === 1 ? row.intervals[0]?.out_at : null,
      intervals: row.intervals,
      times_unknown: row.times_unknown,
    })),
  }
}

/**
 * PD-661's single live source of truth for a person-day overlap check. The anchor day is
 * expanded by 24 hours around its actual intervals; the date bounds include D+2 so an
 * interval attributed to D+1 that runs through midnight can see a D+2 contributor. Rows
 * need not have day_classification output yet. Only completed, current punch pairs (or
 * from-to manual intervals when no pair exists) enter interval arithmetic.
 */
export async function liveCrossContractOverlap(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  personId: string,
  entryDate: string,
): Promise<LiveCrossContractOverlap> {
  const { rows } = await tx.query<LiveAttendanceIntervalRow>(
    `SELECT to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date,
            to_char(ar.entry_date, 'DD/MM/YYYY') AS entry_date_label,
            ar.employment_contract_id, ar.id AS attendance_record_id, ar.site_id,
            site.name_ar AS site_name_ar, job_title.name_ar AS job_title_name_ar,
            person.name_ar AS person_name_ar, person.master_job_number AS job_no,
            COALESCE(dc.actual_seconds, ar.payable_seconds) AS payable_seconds,
            (COALESCE(ap.status, 'open') IN ('open', 'reopened')) AS period_is_mutable,
            (ar.times_unknown OR COALESCE(pp.open_pair_count, 0) > 0 OR
              (COALESCE(pp.pair_count, 0) = 0 AND
                (ar.manual_in_at IS NULL OR ar.manual_out_at IS NULL))) AS times_unknown,
            COALESCE(
              pp.intervals,
              CASE WHEN ar.manual_in_at IS NOT NULL AND ar.manual_out_at IS NOT NULL
                THEN jsonb_build_array(jsonb_build_object('in_at', ar.manual_in_at, 'out_at', ar.manual_out_at))
                ELSE '[]'::jsonb END
            ) AS intervals
       FROM attendance_record ar
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id AND ec.legal_entity_id = ar.legal_entity_id
       JOIN site ON site.id = ec.site_id
       JOIN job_title ON job_title.id = ec.job_title_id
       JOIN person ON person.id = ar.person_id
       LEFT JOIN accounting_period ap
         ON ap.department_id = ec.department_id
        AND trim(ap.year_month) = to_char(ar.entry_date, 'YYYY-MM')
       LEFT JOIN day_classification dc
         ON dc.attendance_record_id = ar.id AND dc.person_id = ar.person_id
        AND dc.legal_entity_id = ar.legal_entity_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS pair_count,
                COUNT(*) FILTER (WHERE p.out_at IS NULL)::int AS open_pair_count,
                jsonb_agg(jsonb_build_object('in_at', p.in_at, 'out_at', p.out_at)
                          ORDER BY p.in_at) FILTER (WHERE p.out_at IS NOT NULL) AS intervals
           FROM punch_pair p
          WHERE p.legal_entity_id = ar.legal_entity_id
            AND p.person_id = ar.person_id
            AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
       ) pp ON TRUE
      WHERE ar.legal_entity_id = $1 AND ar.person_id = $2
        AND ar.entry_date BETWEEN $3::date - 1 AND $3::date + 2
      ORDER BY ar.entry_date, ar.employment_contract_id, ar.id`,
    [legalEntityId, personId, entryDate],
  )

  const subjectRows = rows.filter((row) => row.entry_date === entryDate)
  // Bound the comparison to the anchor day's actual intervals plus 24h on either side.
  // Date bounds above deliberately include D+2, but only live intervals inside this
  // absolute-time window can participate in the anchor day's overlap evidence.
  const anchorIntervals = subjectRows.flatMap((row) => row.intervals)
  const windows = anchorIntervals.flatMap((interval) => {
    const start = Date.parse(String(interval.in_at))
    const end = Date.parse(String(interval.out_at))
    return Number.isFinite(start) && Number.isFinite(end) && end > start
      ? [{ start: start - 24 * 60 * 60 * 1000, end: end + 24 * 60 * 60 * 1000 }]
      : []
  })
  const windowRows = rows.filter((row) => row.entry_date === entryDate || row.intervals.some((interval) => {
    const start = Date.parse(String(interval.in_at))
    const end = Date.parse(String(interval.out_at))
    return Number.isFinite(start) && Number.isFinite(end) &&
      windows.some((window) => start < window.end && end > window.start)
  }))
  const sameDate = summarizeCrossContractIntervals(subjectRows.map((row) => ({
    employment_contract_id: row.employment_contract_id,
    intervals: row.intervals,
  })))
  const acrossDates = summarizeCrossDateContractIntervals(windowRows.map((row) => ({
    entry_date: row.entry_date,
    employment_contract_id: row.employment_contract_id,
    intervals: row.intervals,
  }))).get(entryDate)
  const counterpartKeys = new Set(
    (acrossDates?.counterparts ?? []).map((row) => `${row.entry_date}|${row.employment_contract_id}`),
  )
  const contributions = windowRows.filter((row) =>
    row.entry_date === entryDate || counterpartKeys.has(`${row.entry_date}|${row.employment_contract_id}`),
  )
  const crossDateSeconds = acrossDates?.overlapSeconds ?? 0
  const counterpartDates = [...new Set((acrossDates?.counterparts ?? []).map((row) => row.entry_date))]
    .toSorted()

  return {
    person_id: personId,
    entry_date: entryDate,
    entry_date_label: formatEntryDate(entryDate),
    person_name_ar: subjectRows[0]?.person_name_ar ?? null,
    job_no: subjectRows[0]?.job_no ?? null,
    has_positive_overlap: sameDate.hasPositiveCrossContractOverlap || crossDateSeconds > 0,
    same_date_overlap_seconds: sameDate.overlapSeconds,
    cross_date_overlap_seconds: crossDateSeconds,
    overlap_seconds: sameDate.overlapSeconds + crossDateSeconds,
    interval_union_seconds: sameDate.intervalUnionSeconds,
    cross_date_overlap_dates: counterpartDates,
    subject_rows: subjectRows,
    contributions,
    employment_contract_ids: [...new Set(contributions.map((row) => row.employment_contract_id))].toSorted(),
    attendance_record_ids: [...new Set(contributions.map((row) => row.attendance_record_id))].toSorted(),
    contract_labels_ar: [...new Set(contributions.map((row) =>
      [row.site_name_ar, row.job_title_name_ar].filter((part): part is string => Boolean(part)).join(' — '),
    ))].filter(Boolean).toSorted(),
  }
}

function formatEntryDate(entryDate: string): string {
  const [year, month, day] = entryDate.split('-')
  return `${day}/${month}/${year}`
}
