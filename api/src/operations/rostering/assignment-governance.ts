import { DOMAIN_ERROR_CODES, DomainError, PeriodClosed, PeriodProposed } from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { readAttendanceDayApprovalPredicate } from '../../kernel/approval/index.js'
import { rosterDaysChangedHooks } from './coverage-exception/hooks.js'

/**
 * Direct assignment editing (`PUT /assignments`, `POST /assignments/{id}/close`) held to the
 * same governance as the other ways a roster changes (0745 review; reconciled with 0735's
 * cycle-backed assignments):
 *
 *   1. A LOCKED MONTH'S ROSTER DOES NOT MOVE. The effective roster (`rostering_day`) of every
 *      date of a `closed` or close-`proposed` accounting month the edit's range touches is
 *      read before the write and again after it (and after 0735's cache fill, which never
 *      fills a closed month); any difference refuses the write (`PeriodProposed` or
 *      `PeriodClosed`, by status). A backdated
 *      assignment whose range merely starts in a closed month that it does not change — the
 *      cycle cache leaves that month empty — is allowed, exactly as 0735 intends.
 *   2. NOT UNDER A COVERAGE EXCEPTION. A pending or approved coverage exception proved its
 *      balance against the roster of its window; an assignment edit inside that window would
 *      move the ground under it. Refused (`CoverageExceptionOverlap`) — revoke or wait.
 *   3. TOUCHED APPROVED DAYS REOPEN. Like a flip and a coverage exception, an edit that
 *      changes the roster of an already-approved attendance day sends it back through
 *      approval (`rosterDaysChangedHooks`, the exact dates).
 *
 * What stays legitimate assignment management: opening, closing, splitting — including the
 * bounded authored segment followed by resuming the cycle that 0735 uses for a one-off day.
 * Such an edit is permissioned (`rostering.assignment.write`), audited, reclassified and
 * reopens approved days; it is not four-eyes and not balance-checked. A temporary
 * redistribution that must be approved and must keep the hours balanced is a coverage
 * exception (R-12).
 */

export type ChangedRange = {
  contractId: string
  /** Inclusive. */
  from: string
  /** Exclusive; null = open-ended. */
  to: string | null
}

type Segment = { id: string; valid_from: string; valid_to: string | null }

async function coveringSegment(tx: Tx, contractId: string, date: string): Promise<Segment | undefined> {
  const { rows } = await tx.query<Segment>(
    `SELECT id, valid_from::text AS valid_from, valid_to::text AS valid_to
       FROM pattern_assignment
      WHERE employment_contract_id = $1
        AND valid_from <= $2::date AND (valid_to IS NULL OR $2::date < valid_to)
      LIMIT 1`,
    [contractId, date],
  )
  return rows[0]
}

/** What a `PUT` changes: from its start to the later of its own end and the end of the
 *  segment it splits (a bounded split leaves that segment's tail unassigned). */
export async function putChangedRange(
  tx: Tx,
  input: { employment_contract_id: string; valid_from: string; valid_to: string | null },
): Promise<ChangedRange> {
  const covering = await coveringSegment(tx, input.employment_contract_id, input.valid_from)
  return {
    contractId: input.employment_contract_id,
    from: input.valid_from,
    to: covering ? covering.valid_to : input.valid_to,
  }
}

/** What a close changes: the days between the old and the new end, either direction. */
export async function closeChangedRange(tx: Tx, segmentId: string, newValidTo: string): Promise<ChangedRange | null> {
  const { rows } = await tx.query<{ employment_contract_id: string; valid_to: string | null }>(
    `SELECT employment_contract_id, valid_to::text AS valid_to FROM pattern_assignment WHERE id = $1`,
    [segmentId],
  )
  const row = rows[0]
  if (!row) return null // the repository's own read raises the 404
  if (row.valid_to === null || newValidTo < row.valid_to) {
    return { contractId: row.employment_contract_id, from: newValidTo, to: row.valid_to }
  }
  return { contractId: row.employment_contract_id, from: row.valid_to, to: newValidTo }
}

type LockedMonth = { id: string; year_month: string; status: 'closed' | 'proposed' }

/** The effective roster of every locked-month date the range touches, before a write. */
export type LockedSnapshot = { months: LockedMonth[]; dates: string[]; picture: Map<string, string> }

async function lockedMonthsIn(tx: Tx, range: ChangedRange): Promise<LockedMonth[]> {
  const { rows } = await tx.query<LockedMonth>(
    `SELECT ap.id, trim(ap.year_month) AS year_month, ap.status
       FROM employment_contract ec
       JOIN accounting_period ap ON ap.department_id = ec.department_id
      WHERE ec.id = $1
        AND ap.status IN ('closed', 'proposed')
        AND to_date(trim(ap.year_month), 'YYYY-MM') + INTERVAL '1 month' > $2::date
        AND ($3::date IS NULL OR to_date(trim(ap.year_month), 'YYYY-MM') < $3::date)
      ORDER BY ap.year_month`,
    [range.contractId, range.from, range.to],
  )
  return rows
}

async function rosterPicture(tx: Tx, contractId: string, dates: readonly string[]): Promise<Map<string, string>> {
  if (dates.length === 0) return new Map()
  const sorted = [...dates].toSorted()
  const { rows } = await tx.query<{ date: string; picture: string }>(
    `WITH contract AS (
       SELECT id, person_id FROM employment_contract WHERE id = $1
     ),
     -- Compare effective clock windows, not shift_type ids: different catalog rows can
     -- name the same clocks, while a changed clock changes attendance pairing and payroll.
     shift_windows AS (
       SELECT w.date,
              jsonb_agg(
                jsonb_build_array(w.window_start::text, w.window_end::text, w.crosses_midnight)
                ORDER BY w.source, w.window_start, w.window_end, w.crosses_midnight
              ) AS shape
         FROM contract ec
         CROSS JOIN LATERAL rostering_shift_windows(
           ARRAY[ec.person_id]::text[], $2::date, $3::date
         ) w
        WHERE w.employment_contract_id = ec.id
        GROUP BY w.date
     )
     SELECT to_char(d.date, 'YYYY-MM-DD') AS date,
            -- «no roster» is one fact whatever produced it: no segment, or a segment whose
            -- pattern has no day there (0735's cache never fills a closed month).
            CASE WHEN d.day_kind IS NULL THEN 'none'
                 ELSE concat_ws(
                   '|', d.source, d.day_kind, d.pattern_code, d.required_seconds,
                   -- rostering_day exposes the split flag but not the cycle crew's role.
                   d.roster_seconds,
                   -- A special-period ratio can round two source values alike on payroll
                   -- while bill_original still distinguishes their unadjusted seconds.
                   CASE WHEN d.source = 'segment' THEN pd.seconds END,
                   d.boundary_split,
                   CASE WHEN d.source = 'segment' THEN pd.boundary_role END,
                   COALESCE(shift_windows.shape, '[]'::jsonb)::text
                 )
            END AS picture
       FROM rostering_day(ARRAY[$1]::text[], $2::date, $3::date, 'payroll') d
       LEFT JOIN pattern_assignment pa
         ON pa.employment_contract_id = d.employment_contract_id
        AND pa.valid_from <= d.date AND (pa.valid_to IS NULL OR d.date < pa.valid_to)
        AND d.source = 'segment'
       LEFT JOIN pattern_day pd
         ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date = d.date
       LEFT JOIN shift_windows ON shift_windows.date = d.date
      WHERE to_char(d.date, 'YYYY-MM-DD') = ANY($4::text[])`,
    [contractId, sorted[0], sorted[sorted.length - 1], sorted],
  )
  const picture = new Map(rows.map((row) => [row.date, row.picture]))
  // A date the walk has no row for is itself a fact («no roster»), recorded as such.
  return new Map(sorted.map((date) => [date, picture.get(date) ?? 'none']))
}

/** Rule 1, first half: read the locked dates' roster before the write. */
export async function snapshotLockedRoster(tx: Tx, range: ChangedRange): Promise<LockedSnapshot> {
  const months = await lockedMonthsIn(tx, range)
  const dates: string[] = []
  for (const month of months) {
    const first = `${month.year_month}-01`
    const next = new Date(Date.parse(`${first}T00:00:00Z`))
    next.setUTCMonth(next.getUTCMonth() + 1)
    for (let d = new Date(Date.parse(`${first}T00:00:00Z`)); d < next; d.setUTCDate(d.getUTCDate() + 1)) {
      const date = d.toISOString().slice(0, 10)
      if (date >= range.from && (range.to === null || date < range.to)) dates.push(date)
    }
  }
  return { months, dates, picture: await rosterPicture(tx, range.contractId, dates) }
}

/** Rule 1, second half: after the write (and the cycle-cache fill), nothing locked moved. */
export async function assertLockedRosterUnchanged(tx: Tx, range: ChangedRange, before: LockedSnapshot): Promise<void> {
  if (before.dates.length === 0) return
  const after = await rosterPicture(tx, range.contractId, before.dates)
  const moved = before.dates.find((date) => after.get(date) !== before.picture.get(date))
  if (!moved) return
  const month = before.months.find((m) => moved.startsWith(m.year_month)) ?? before.months[0]!
  if (month.status === 'proposed') {
    throw new PeriodProposed({ periodId: month.id, yearMonth: month.year_month })
  }
  throw new PeriodClosed({ periodId: month.id, yearMonth: month.year_month, status: 'closed' })
}

/** Rule 2. */
export async function assertAssignmentChangeAllowed(tx: Tx, range: ChangedRange): Promise<void> {
  const { rows: exceptions } = await tx.query<{ id: string; from_date: string; to_date: string }>(
    `SELECT id, from_date::text AS from_date, to_date::text AS to_date
       FROM roster_coverage_exception
      WHERE employment_contract_id = $1
        AND status IN ('pending', 'approved')
        AND daterange(from_date, to_date, '[]') && daterange($2::date, $3::date, '[)')
      ORDER BY from_date
      LIMIT 1`,
    [range.contractId, range.from, range.to],
  )
  const exception = exceptions[0]
  if (exception) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.CoverageExceptionOverlap,
      status: 409,
      messageAr: `يوجد استثناء تغطية على الأيام ${exception.from_date} – ${exception.to_date} — اسحبه أو انتظر انتهاءه قبل تعديل الإسناد`,
      messageEn:
        `coverage exception ${exception.id} (${exception.from_date}..${exception.to_date}) rests on this ` +
        'roster; revoke it before editing the assignment under it',
      details: { conflicting_exception_id: exception.id },
    })
  }
}

/**
 * A NEW SEGMENT STARTS ON A DAY ITS CONTRACT IS VALID (PD-776). `PUT /assignments` opens
 * or splits at `valid_from`; a contract that has not started or has already ended on that
 * day cannot take a new roster from it. The R-5 form only offers contracts live on the
 * start date, but the person list now also shows ex-employees, so the rule is the
 * server's. Closing and shortening an existing segment are not opens and stay allowed.
 */
export async function assertContractEffectiveOn(tx: Tx, contractId: string, date: string): Promise<void> {
  const { rows } = await tx.query<{ effective_from: string; effective_to: string | null }>(
    `SELECT effective_from::text AS effective_from, effective_to::text AS effective_to
       FROM employment_contract WHERE id = $1`,
    [contractId],
  )
  const contract = rows[0]
  // A missing contract is the trigger's own 'does not exist' error, unchanged.
  if (!contract) return
  if (contract.effective_from <= date && (contract.effective_to === null || date < contract.effective_to)) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ContractNotEffective,
    status: 422,
    messageAr: 'العقد غير ساري في تاريخ بدء الإسناد — اختر تاريخاً ضمن مدة العقد',
    messageEn: `contract ${contractId} is not effective on ${date}`,
    details: {
      contract_id: contractId,
      valid_from: date,
      effective_from: contract.effective_from,
      effective_to: contract.effective_to,
    },
  })
}

/** Refusal-free half 4: reopen the approved attendance days the edit touched. */
export async function reopenTouchedDays(tx: Tx, range: ChangedRange, ctx: WriteContext): Promise<void> {
  const { rows } = await tx.query<{ id: string; date: string; legal_entity_id: string; person_id: string }>(
    `SELECT ar.id, ar.entry_date::text AS date, ar.legal_entity_id, ec.person_id
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      WHERE ar.employment_contract_id = $1
        AND ar.entry_date >= $2::date
        AND ($3::date IS NULL OR ar.entry_date < $3::date)
      ORDER BY ar.entry_date, ar.id`,
    [range.contractId, range.from, range.to],
  )
  const first = rows[0]
  if (!first) return
  const approvals = await readAttendanceDayApprovalPredicate(tx, {
    legalEntityId: first.legal_entity_id,
    attendanceRecordIds: rows.map((row) => row.id),
  })
  const approvedIds = new Set(approvals.filter((row) => row.approved).map((row) => row.attendance_record_id))
  const approvedDates = [...new Set(rows.filter((row) => approvedIds.has(row.id)).map((row) => row.date))]
  if (approvedDates.length === 0) return
  await rosterDaysChangedHooks.run({
    tx,
    legalEntityId: first.legal_entity_id,
    contractId: range.contractId,
    personId: first.person_id,
    actorId: ctx.actorId,
    dates: approvedDates,
    reason: 'assignment_edit',
  })
}
