import type { Tx } from '../../platform/db/tx.js'
import {
  summarizeCrossContractIntervals,
  summarizeCrossDateContractIntervals,
} from './cross-contract-overlap.js'
import type {
  LiveAttendanceIntervalRow,
  LiveCrossContractOverlap,
} from './cross-contract-overlap-live.js'
import { effectiveSegmentPredicateForDay } from './segments/effective-segments.js'

export type PersonDayOverlapKey = { personId: string; entryDate: string }

type KeyedLiveAttendanceIntervalRow = LiveAttendanceIntervalRow & {
  target_person_id: string
  target_entry_date: string
}

/**
 * Set-oriented equivalent of `liveCrossContractOverlap` for a person-day batch.
 * It reads the same live attendance inputs and applies the same overlap summaries, while
 * sharing one query across all requested person/date keys instead of one query per key.
 */
export async function liveCrossContractOverlaps(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  keys: readonly PersonDayOverlapKey[],
): Promise<Map<string, LiveCrossContractOverlap>> {
  const uniqueKeys = [...new Map(keys.map((key) => [overlapKey(key.personId, key.entryDate), key])).values()]
  if (uniqueKeys.length === 0) return new Map()

  const { rows } = await tx.query<KeyedLiveAttendanceIntervalRow>(
    `WITH touched AS (
       SELECT * FROM unnest($2::text[], $3::date[]) AS k(person_id, entry_date)
     )
     SELECT touched.person_id AS target_person_id,
            to_char(touched.entry_date, 'YYYY-MM-DD') AS target_entry_date,
            to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date,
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
       FROM touched
       JOIN attendance_record ar
         ON ar.legal_entity_id = $1 AND ar.person_id = touched.person_id
        AND ar.entry_date BETWEEN touched.entry_date - 1 AND touched.entry_date + 2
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
      ORDER BY touched.person_id, touched.entry_date, ar.entry_date, ar.employment_contract_id, ar.id`,
    [legalEntityId, uniqueKeys.map((key) => key.personId), uniqueKeys.map((key) => key.entryDate)],
  )

  const rowsByKey = new Map<string, KeyedLiveAttendanceIntervalRow[]>()
  for (const row of rows) {
    const key = overlapKey(row.target_person_id, row.target_entry_date)
    const grouped = rowsByKey.get(key) ?? []
    grouped.push(row)
    rowsByKey.set(key, grouped)
  }

  return new Map(uniqueKeys.map((key) => {
    const id = overlapKey(key.personId, key.entryDate)
    return [id, summarizeLiveRows(key.personId, key.entryDate, rowsByKey.get(id) ?? [])]
  }))
}

function summarizeLiveRows(
  personId: string,
  entryDate: string,
  rows: readonly LiveAttendanceIntervalRow[],
): LiveCrossContractOverlap {
  const subjectRows = rows.filter((row) => row.entry_date === entryDate)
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
    cross_date_overlap_dates: [...new Set((acrossDates?.counterparts ?? []).map((row) => row.entry_date))]
      .toSorted(),
    subject_rows: [...subjectRows],
    contributions: [...contributions],
    employment_contract_ids: [...new Set(contributions.map((row) => row.employment_contract_id))].toSorted(),
    attendance_record_ids: [...new Set(contributions.map((row) => row.attendance_record_id))].toSorted(),
    contract_labels_ar: [...new Set(contributions.map((row) =>
      [row.site_name_ar, row.job_title_name_ar].filter((part): part is string => Boolean(part)).join(' — '),
    ))].filter(Boolean).toSorted(),
  }
}

function overlapKey(personId: string, entryDate: string): string {
  return `${personId}|${entryDate}`
}

function formatEntryDate(entryDate: string): string {
  const [year, month, day] = entryDate.split('-')
  return `${day}/${month}/${year}`
}
