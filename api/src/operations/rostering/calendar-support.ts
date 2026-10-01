import { NotFoundException } from '@nestjs/common'
import { DOMAIN_ERROR_CODES, DomainError, type SpecialPeriodOverlapDetails } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'
import type { Tx } from '../../platform/db/tx.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { findFrozenPeriods, frozenPeriodError } from '../../platform/periods/frozen-periods.js'

/**
 * Small helpers shared by `holiday.service.ts` and `special-period.service.ts` — kept
 * here rather than copied twice, and kept OUT of `index.ts` for the same reason
 * `kernel/org/support.ts` is kept out of ITS module's `index.ts`: none of it is part of
 * the module's public surface (index.ts's own header: "the module's ONLY public API").
 *
 * `writeContextFrom` and `notFoundOn404` deliberately mirror `kernel/org/support.ts`
 * rather than importing it: that file is a private helper of `kernel/org`, not part of
 * its `index.ts`, and CONVENTIONS §1's module-boundary rule ("cross-module imports go
 * through [index.ts]") is about internals just as much as it is about foreign keys.
 */

export type Queryable = Pick<Tx, 'query'>

export type HolidayDateScope = { legalEntityId: string; date: string }

function previousDate(date: string): string {
  const previous = new Date(`${date}T00:00:00Z`)
  previous.setUTCDate(previous.getUTCDate() - 1)
  return previous.toISOString().slice(0, 10)
}

/**
 * Classification freshness (30 Sep 2026): a holiday mutation can change the holiday
 * buckets of attendance entered on the holiday date or the date before it (PD-621). Refuse
 * only when those exact entity/date scopes have attendance or an effective roster day in a
 * proposed department-month; the query derives all touched departments in one set operation.
 */
export async function assertHolidayDatesNotProposed(
  tx: Tx,
  scopes: readonly HolidayDateScope[],
): Promise<void> {
  if (scopes.length === 0) return
  const affected = new Map<string, HolidayDateScope>()
  for (const scope of scopes) {
    for (const date of [scope.date, previousDate(scope.date)]) {
      affected.set(`${scope.legalEntityId}\u0000${date}`, { legalEntityId: scope.legalEntityId, date })
    }
  }

  const { rows } = await tx.query<{ date: string; department_id: string }>(
    `WITH affected_dates AS (
           SELECT DISTINCT a.legal_entity_id, a.date::date AS date
             FROM jsonb_to_recordset($1::jsonb) AS a(legal_entity_id text, date text)
         ), touched_departments AS (
           SELECT d.date, ec.department_id
             FROM affected_dates d
             JOIN attendance_record ar ON ar.entry_date = d.date
             JOIN employment_contract ec
               ON ec.id = ar.employment_contract_id
              AND ec.legal_entity_id = d.legal_entity_id
            WHERE ec.department_id IS NOT NULL
           UNION
           SELECT d.date, ec.department_id
             FROM affected_dates d
             JOIN pattern_assignment pa
               ON pa.valid_from <= d.date AND (pa.valid_to IS NULL OR d.date < pa.valid_to)
             JOIN employment_contract ec
               ON ec.id = pa.employment_contract_id
              AND ec.legal_entity_id = d.legal_entity_id
             JOIN LATERAL rostering_day(ARRAY[ec.id]::text[], d.date, d.date, 'payroll') rd
               ON rd.day_kind IS NOT NULL
            WHERE ec.department_id IS NOT NULL
         )
         SELECT DISTINCT to_char(date, 'YYYY-MM-DD') AS date, department_id
           FROM touched_departments
          ORDER BY date, department_id`,
    [JSON.stringify(
      [...affected.values()].map(({ legalEntityId, date }) => ({
        legal_entity_id: legalEntityId,
        date,
      })),
    )],
  )

  // Accounting periods freeze a whole department-month. Group the affected departments
  // by the months that actually contain one of these dates so an unrelated month between
  // a move's source and destination is never treated as touched.
  const byMonth = new Map<string, { dates: string[]; departments: Set<string> }>()
  for (const row of rows) {
    const month = row.date.slice(0, 7)
    const current = byMonth.get(month) ?? { dates: [], departments: new Set<string>() }
    current.dates.push(row.date)
    current.departments.add(row.department_id)
    byMonth.set(month, current)
  }
  for (const touched of byMonth.values()) {
    const dates = touched.dates.toSorted()
    const frozen = await findFrozenPeriods(tx, {
      departmentIds: [...touched.departments],
      from: dates[0]!,
      to: dates.at(-1)!,
    })
    const proposed = frozen.find((period) => period.status === 'proposed')
    if (proposed) throw frozenPeriodError(proposed)
  }
}

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a bug, not `undefined`. */
export function onlyRow<T>(rows: readonly T[], what: string, id: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`${what} ${id} does not exist`)
  return row
}

/** Builds the `WriteContext` every repository write needs, from the request's session. */
export function writeContextFrom(req: HttpRequest, reason?: string): WriteContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    reason,
    ip: req.ip,
  }
}

/**
 * The "does not exist" → 404 translation every controller in this module shares — the
 * same pattern `kernel/org/support.ts`'s `notFoundOn404` and `RuleSetController.get` use:
 * services throw a plain `Error` naming the row, and only the HTTP layer knows that
 * means 404.
 */
export async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

/** True when `error` carries a Postgres SQLSTATE equal to `code`. */
function hasSqlState(error: unknown, code: string): error is { code: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === code
  )
}

/** `23505` — a UNIQUE constraint violation (`holiday_calendar_one_per_year`, `holiday_one_per_date`). */
function isUniqueViolation(error: unknown): boolean {
  return hasSqlState(error, '23505')
}

/**
 * `23P01` — an EXCLUDE-constraint or `RAISE ... USING ERRCODE = 'exclusion_violation'`
 * refusal. PD-83: BOTH `special_period_adjustment_no_overlap` (the table's own EXCLUDE)
 * and `special_period_at_most_one_per_day()` (migration 0202's trigger, which raises
 * with this same SQLSTATE on purpose) answer through this one branch — the trigger's
 * own comment says so: "the API's existing 23P01 mapping answers 409
 * SpecialPeriodOverlap without a second branch."
 */
function isExclusionViolation(error: unknown): boolean {
  return hasSqlState(error, '23P01')
}

/**
 * Runs a write that may collide with a UNIQUE constraint and, on `23505`, converts the
 * raw Postgres error into CONVENTIONS §4's one envelope — a 409 naming what already
 * exists, never a bubbled-up `DatabaseError`.
 *
 * `findExisting` runs on a FRESH connection (`appPool()`, never the failed
 * transaction's client): once `write()` throws, the transaction that hit the constraint
 * is aborted and refuses every further query until it rolls back, so the lookup that
 * explains the refusal cannot share that connection (the same reasoning
 * `kernel/org/support.ts`'s `withOverlapMapped` documents for the EXCLUDE case).
 *
 * Reuses `DatedRowStarted` rather than inventing a new code: this package
 * (`packages/contracts`) is out of this task's scope to edit, and "this key is already
 * on file" is the same family of refusal — "this period/row is already spoken for" —
 * PD-40's reasoning already gave that code to department and commercial-contract overlaps.
 */
export async function withUniqueMapped<T>(
  entity: 'holiday calendar' | 'holiday',
  write: () => Promise<T>,
  findExisting: () => Promise<Record<string, unknown> | undefined>,
): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const existing = await findExisting().catch(() => undefined)
    const entityLabelAr = {
      'holiday calendar': 'تقويم العطل',
      holiday: 'العطلة',
    } satisfies Record<'holiday calendar' | 'holiday', string>
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: `${entityLabelAr[entity]} موجود بالفعل`,
      messageEn: `${entityLabelAr[entity]} already exists for the given key`,
      details: existing ?? {},
    })
  }
}

export type SpecialPeriodOverlapContext = {
  scopeKind: string
  scopeRef: string
  rosterPatternId: string | null
  validFrom: string
  validTo: string
  /** Excluded from the conflict search — an update colliding with itself is not a conflict. */
  excludeId?: string
}

/**
 * The `special_period_adjustment` row that would collide with `context` — by the SAME
 * key PD-83's trigger and the table's EXCLUDE both use: same `scope_kind` + `scope_ref`,
 * an overlapping `[valid_from, valid_to)`, and a pattern dimension that collides when
 * EITHER side is `null` (an all-patterns window) or both name the same pattern.
 */
async function findOverlappingSpecialPeriod(
  context: SpecialPeriodOverlapContext,
): Promise<{ id: string; name_ar: string; valid_from: string; valid_to: string } | undefined> {
  const { rows } = await appPool().query<{
    id: string
    name_ar: string
    valid_from: string
    valid_to: string
  }>(
    `SELECT id, name_ar, valid_from::text AS valid_from, valid_to::text AS valid_to
       FROM special_period_adjustment
      WHERE scope_kind = $1 AND scope_ref = $2 AND archived_at IS NULL
        AND (roster_pattern_id IS NULL OR $3::text IS NULL OR roster_pattern_id = $3)
        AND daterange(valid_from, valid_to, '[)') && daterange($4::date, $5::date, '[)')
        AND ($6::text IS NULL OR id <> $6)
      LIMIT 1`,
    [
      context.scopeKind,
      context.scopeRef,
      context.rosterPatternId,
      context.validFrom,
      context.validTo,
      context.excludeId ?? null,
    ],
  )
  return rows[0]
}

/**
 * Runs a special-period write that may collide with `special_period_adjustment_no_overlap`
 * (the EXCLUDE) or `special_period_at_most_one_per_day()` (the trigger, PD-83) and, on
 * either — both raise `23P01` — converts the raw Postgres error into `409
 * SpecialPeriodOverlap`, naming the conflicting window (`SpecialPeriodOverlapDetails`).
 */
export async function withSpecialPeriodOverlapMapped<T>(
  write: () => Promise<T>,
  context: SpecialPeriodOverlapContext,
): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if (!isExclusionViolation(error)) throw error
    const conflicting = await findOverlappingSpecialPeriod(context).catch(() => undefined)
    const details: SpecialPeriodOverlapDetails = {
      scope_kind: context.scopeKind as SpecialPeriodOverlapDetails['scope_kind'],
      scope_ref: context.scopeRef,
      roster_pattern_id: context.rosterPatternId,
      conflicting_window: conflicting ?? { id: '', name_ar: '', valid_from: '', valid_to: '' },
    }
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.SpecialPeriodOverlap,
      status: 409,
      messageAr: 'نافذة الفترة الخاصة تتداخل مع نافذة أخرى لنفس النطاق والنمط',
      messageEn:
        'special period window overlaps another window for the same scope and pattern ' +
        '(spec §2.4: at most one window may be in force on a day, PD-83)',
      details: details as unknown as Record<string, unknown>,
    })
  }
}

// ------------------------------------------------ regenerating pattern_day's day_kind
//
// spec §2.6 / PD-66: a holiday change touches `day_kind` and NOTHING ELSE — `seconds`,
// `shift_type_id`, the boundary flags are all untouched. The predicate is symmetric on
// purpose: `convert` flips `work` -> `public_holiday` on the way in, `revert` flips it
// back on archive, over the SAME (legal entity, live pattern, date) set, so a holiday
// that changed nothing (a rest day, PD-66) is provably a no-op in both directions.

/**
 * Flips every LIVE pattern's `work` day on `date`, within `legalEntityId`, to
 * `public_holiday` — carrying its own `seconds` unchanged (PD-66, PRD-INV-22). Returns
 * the number of DISTINCT patterns actually converted.
 */
export async function convertPatternDaysToHoliday(
  tx: Tx,
  legalEntityId: string,
  date: string,
): Promise<number> {
  const { rows } = await tx.query<{ roster_pattern_id: string }>(
    `UPDATE pattern_day pd
        SET day_kind = 'public_holiday'
       FROM roster_pattern rp
      WHERE pd.roster_pattern_id = rp.id
        AND rp.legal_entity_id = $1
        AND rp.retired_at IS NULL
        AND pd.date = $2::date
        AND pd.day_kind = 'work'
      RETURNING pd.roster_pattern_id AS roster_pattern_id`,
    [legalEntityId, date],
  )
  return new Set(rows.map((row) => row.roster_pattern_id)).size
}

/**
 * The same conversion seen from the PATTERN's side (G-04): flips `rosterPatternId`'s `work`
 * days that fall on an active holiday of its legal entity to `public_holiday`, `seconds`
 * untouched (PD-66). A holiday converts every live pattern whatever the order of the two
 * writes — `convertPatternDaysToHoliday` covers a holiday arriving after the pattern, the
 * generator (`yearly-plan.ts#loadHolidayDates`) a generated pattern, and this an AUTHORED
 * pattern's days written after the holiday (R-3's day grid, the seed). Returns the number
 * of days converted.
 */
export async function convertPatternHolidays(tx: Tx, rosterPatternId: string): Promise<number> {
  const { rowCount } = await tx.query(
    `UPDATE pattern_day pd
        SET day_kind = 'public_holiday'
       FROM roster_pattern rp, holiday h
       JOIN holiday_calendar hc ON hc.id = h.calendar_id
      WHERE pd.roster_pattern_id = $1
        AND rp.id = pd.roster_pattern_id
        AND rp.retired_at IS NULL
        AND hc.legal_entity_id = rp.legal_entity_id
        AND h.archived_at IS NULL
        AND h.date = pd.date
        AND pd.day_kind = 'work'`,
    [rosterPatternId],
  )
  return rowCount ?? 0
}

/** The archival converse of `convertPatternDaysToHoliday` — `public_holiday` back to `work`. */
export async function revertPatternDaysFromHoliday(
  tx: Tx,
  legalEntityId: string,
  date: string,
): Promise<number> {
  const { rows } = await tx.query<{ roster_pattern_id: string }>(
    `UPDATE pattern_day pd
        SET day_kind = 'work'
       FROM roster_pattern rp
      WHERE pd.roster_pattern_id = rp.id
        AND rp.legal_entity_id = $1
        AND rp.retired_at IS NULL
        AND pd.date = $2::date
        AND pd.day_kind = 'public_holiday'
      RETURNING pd.roster_pattern_id AS roster_pattern_id`,
    [legalEntityId, date],
  )
  return new Set(rows.map((row) => row.roster_pattern_id)).size
}

/**
 * How many LIVE patterns currently carry a `public_holiday` day on `date`, within
 * `legalEntityId` — A-8's own number (`HolidayRow.affected_pattern_count`), computed at
 * READ time rather than stored, so it is always the live state of `pattern_day` and
 * never a count frozen at the moment the holiday was created.
 */
export async function affectedPatternCountOn(
  queryable: Queryable,
  legalEntityId: string,
  date: string,
): Promise<number> {
  const { rows } = await queryable.query<{ count: string }>(
    `SELECT count(DISTINCT rp.id)::text AS count
       FROM pattern_day pd
       JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
      WHERE pd.date = $2::date AND pd.day_kind = 'public_holiday'
        AND rp.retired_at IS NULL AND rp.legal_entity_id = $1`,
    [legalEntityId, date],
  )
  return Number(rows[0]?.count ?? '0')
}
