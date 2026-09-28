import { DOMAIN_ERROR_CODES, DomainError, PeriodClosed } from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { rosterDaysChangedHooks } from './coverage-exception/hooks.js'

/**
 * Direct assignment editing (`PUT /assignments`, `POST /assignments/{id}/close`) held to the
 * same governance as the other two ways a roster changes (0745 review):
 *
 *   1. NOT INTO A LOCKED MONTH. A segment edit that changes what the roster demanded on a
 *      day of a `closed` or close-`proposed` accounting month is refused (`PeriodClosed`) —
 *      the payroll lock, not a silent rewrite of a paid month.
 *   2. NOT UNDER A COVERAGE EXCEPTION. A pending or approved coverage exception proved its
 *      balance against the roster of its window; an assignment edit inside that window would
 *      move the ground under it. Refused (`CoverageExceptionOverlap`) — revoke or wait.
 *   3. NOT AS A TEMPORARY SWAP. A BOUNDED segment strictly inside a standing one used to
 *      shrink the standing segment and leave everything after the bounded one unassigned —
 *      the ungoverned way to move a worker onto another pattern for a few days. Refused
 *      (`AssignmentWouldLeaveGap`): a temporary change is a coverage exception (R-12), a
 *      permanent one is a flip (R-6) or an open-ended assignment.
 *   4. TOUCHED APPROVED DAYS REOPEN. Like a flip and a coverage exception, an edit that
 *      changes the roster of an already-approved attendance day sends it back through
 *      approval (`rosterDaysChangedHooks`, the exact dates).
 *
 * Everything else about assignment management — opening, splitting open-ended, closing —
 * is unchanged.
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

export class AssignmentWouldLeaveGap extends DomainError {
  constructor(details: { standing_segment_id: string; standing_valid_to: string | null; requested_valid_to: string }) {
    super({
      code: DOMAIN_ERROR_CODES.AssignmentWouldLeaveGap,
      status: 409,
      messageAr:
        'إسناد محدود المدة داخل مقطع قائم يترك بقية المقطع بلا روستر — للتغيير المؤقت استخدم استثناء التغطية، وللتغيير الدائم استخدم قلب الروستر أو إسناداً مفتوحاً',
      messageEn:
        'a bounded assignment inside a standing segment would leave the rest of that segment unassigned — ' +
        'use a coverage exception for a temporary change, a flip or an open-ended assignment for a permanent one',
      details,
    })
  }
}

/** What a `PUT` changes, and refusal 3 above. */
export async function putChangedRange(
  tx: Tx,
  input: { employment_contract_id: string; valid_from: string; valid_to: string | null },
): Promise<ChangedRange> {
  const covering = await coveringSegment(tx, input.employment_contract_id, input.valid_from)
  if (
    covering &&
    covering.valid_from < input.valid_from &&
    input.valid_to !== null &&
    (covering.valid_to === null || input.valid_to < covering.valid_to)
  ) {
    throw new AssignmentWouldLeaveGap({
      standing_segment_id: covering.id,
      standing_valid_to: covering.valid_to,
      requested_valid_to: input.valid_to,
    })
  }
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

/** Refusals 1 and 2. */
export async function assertAssignmentChangeAllowed(tx: Tx, range: ChangedRange): Promise<void> {
  const { rows: locked } = await tx.query<{ id: string; year_month: string; status: string }>(
    `SELECT ap.id, trim(ap.year_month) AS year_month, ap.status
       FROM employment_contract ec
       JOIN accounting_period ap ON ap.department_id = ec.department_id
      WHERE ec.id = $1
        AND ap.status IN ('closed', 'proposed')
        AND to_date(trim(ap.year_month), 'YYYY-MM') + INTERVAL '1 month' > $2::date
        AND ($3::date IS NULL OR to_date(trim(ap.year_month), 'YYYY-MM') < $3::date)
      ORDER BY ap.year_month
      LIMIT 1`,
    [range.contractId, range.from, range.to],
  )
  const month = locked[0]
  if (month) throw new PeriodClosed({ periodId: month.id, yearMonth: month.year_month, status: month.status })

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

/** Refusal-free half 4: reopen the approved attendance days the edit touched. */
export async function reopenTouchedDays(tx: Tx, range: ChangedRange, ctx: WriteContext): Promise<void> {
  const { rows } = await tx.query<{ date: string; legal_entity_id: string; person_id: string }>(
    `SELECT DISTINCT ar.entry_date::text AS date, ec.legal_entity_id, ec.person_id
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      WHERE ar.employment_contract_id = $1
        AND ar.status = 'approved'
        AND ar.entry_date >= $2::date
        AND ($3::date IS NULL OR ar.entry_date < $3::date)
      ORDER BY 1`,
    [range.contractId, range.from, range.to],
  )
  const first = rows[0]
  if (!first) return
  await rosterDaysChangedHooks.run({
    tx,
    legalEntityId: first.legal_entity_id,
    contractId: range.contractId,
    personId: first.person_id,
    actorId: ctx.actorId,
    dates: rows.map((r) => r.date),
    reason: 'assignment_edit',
  })
}
