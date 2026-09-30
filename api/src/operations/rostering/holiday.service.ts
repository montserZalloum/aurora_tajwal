import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CreateHolidayCalendarInput,
  type CreateHolidayInput,
  type HolidayConfirmationInput,
  type HolidayConfirmationResponse,
  type HolidayDateImpactQuery,
  type HolidayImpact,
  type HolidayListTotals,
  type HolidayCalendarRow,
  type HolidayRow,
  type ListHolidayCalendarsQuery,
  type ListHolidaysQuery,
  type PutHolidayRecognitionInput,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import {
  convertPatternDaysToHoliday,
  assertHolidayDatesNotProposed,
  onlyRow,
  revertPatternDaysFromHoliday,
  withUniqueMapped,
  type Queryable,
} from './calendar-support.js'
import { HolidayInPaidPayroll } from './holiday-errors.js'
import { holidayBlockImpact, holidayDateImpact } from './holiday-impact.js'
import { holidayRecognitionHooks } from './holiday-hooks.js'
import type { HolidayService, ListResult } from './index.js'
import { drainRefreshQueue } from './projections/drain.js'

/**
 * `holiday_calendar` / `holiday` / `client_holiday_recognition` (BR-22, FR-FRI-11;
 * phase-2 spec §1.4, §2.6; migration 0200; case B7; gate.md §2, §2a).
 *
 * TWO LEVELS, ONE CALENDAR (FR-FRI-11). The internal payroll effect —
 * `pattern_day.day_kind = public_holiday` — is BINDING for every live pattern in the
 * legal entity, whatever any client thinks of the day; the per-client BILLING
 * recognition is a contract option recorded in `client_holiday_recognition`, and a
 * contract with no row for a holiday resolves through the DD-8 default and is reported
 * as a `warning` on the LIST envelope, never defaulted silently and never written.
 *
 * A HOLIDAY CHANGE TOUCHES `day_kind` AND NOTHING ELSE (PD-66, PRD-INV-22). Creating a
 * holiday flips the affected patterns' `work` days on that date to `public_holiday`,
 * carrying their own `seconds` unchanged; a `rest` day (PD-66's own example, Cementra's
 * Friday 29 May 2026) has nothing for a holiday to convert and stays `rest`. Archiving
 * (`HolidayService.archive()`, PD-86 — there is no DELETE, INV-10) reverts exactly the
 * same set back to `work`.
 *
 * `affected_pattern_count` is never stored: it is the LIVE count of patterns carrying a
 * `public_holiday` day on that date, recomputed on every read
 * (`calendar-support.ts#affectedPatternCountOn`), so a pattern retired or generated
 * after the holiday was created is reflected without anybody re-running anything.
 */

// ---------------------------------------------------------------------- shared reads

const HOLIDAY_COLUMNS = `
  h.id, hc.legal_entity_id, h.calendar_id, to_char(h.date, 'YYYY-MM-DD') AS date,
  h.name_ar, h.block_id, h.length_days, h.day_index,
  h.confirmed_at::text AS confirmed_at, h.confirmed_by,
  cu.display_name AS confirmed_by_display_name,
  h.created_by, h.created_at::text AS created_at, h.archived_at::text AS archived_at,
  COALESCE(
    (SELECT jsonb_agg(jsonb_build_object(
        'commercial_contract_id', r.commercial_contract_id,
        'recognised', r.recognised,
        'billing_treatment', r.billing_treatment
      ) ORDER BY r.commercial_contract_id)
       FROM client_holiday_recognition r WHERE r.holiday_id = h.id),
    '[]'::jsonb
  ) AS recognitions,
  (SELECT count(DISTINCT rp.id)::int
     FROM pattern_day pd JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
    WHERE pd.date = h.date AND pd.day_kind = 'public_holiday'
      AND rp.retired_at IS NULL AND rp.legal_entity_id = hc.legal_entity_id
  ) AS affected_pattern_count`

async function readHolidayRow(queryable: Queryable, id: string): Promise<HolidayRow> {
  const { rows } = await queryable.query<HolidayRow>(
    `SELECT ${HOLIDAY_COLUMNS}
       FROM holiday h
       JOIN holiday_calendar hc ON hc.id = h.calendar_id
       LEFT JOIN user_account cu ON cu.id = h.confirmed_by
      WHERE h.id = $1`,
    [id],
  )
  return onlyRow(rows, 'holiday', id)
}

async function readCalendarLegalEntityId(queryable: Queryable, calendarId: string): Promise<string> {
  const { rows } = await queryable.query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM holiday_calendar WHERE id = $1',
    [calendarId],
  )
  const row = rows[0]
  if (!row) throw new Error(`holiday calendar ${calendarId} does not exist`)
  return row.legal_entity_id
}

async function findExistingCalendarYear(year: number): Promise<{ id: string } | undefined> {
  // One legal entity is seeded in this deployment (CONVENTIONS §3: "defaulting to the
  // single seeded row"); the UNIQUE constraint is `(legal_entity_id, year)` and this
  // mirrors it well enough to name the row a 409 collided with without threading a
  // legal-entity id through `WriteContext`, which does not carry one.
  const { rows } = await appPool().query<{ id: string }>(
    'SELECT id FROM holiday_calendar WHERE year = $1 LIMIT 1',
    [year],
  )
  return rows[0]
}

async function findExistingHoliday(
  calendarId: string,
  date: string,
): Promise<{ id: string } | undefined> {
  const { rows } = await appPool().query<{ id: string }>(
    'SELECT id FROM holiday WHERE calendar_id = $1 AND date = $2::date LIMIT 1',
    [calendarId, date],
  )
  return rows[0]
}

// --------------------------------------------------------------------- calendar CRUD

class HolidayCalendarRepository extends Repository<HolidayCalendarRow> {
  protected readonly table = 'holiday_calendar'

  async create(input: CreateHolidayCalendarInput, ctx: WriteContext): Promise<HolidayCalendarRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withUniqueMapped(
        'holiday calendar',
        async () => {
          const id = ulid()
          const { rows } = await tx.query<HolidayCalendarRow>(
            // A brand-new calendar has no holidays, so the derived status is a literal:
            // `unconfirmed` with zero blocks. The derivation lives in `calendars()` (and
            // nowhere else) because a calendar only acquires blocks over time.
            `INSERT INTO holiday_calendar (id, year, created_by)
             VALUES ($1, $2, $3)
             RETURNING id, legal_entity_id, year, created_by,
                       created_at::text AS created_at, 0 AS holiday_count,
                       0 AS block_count, 0 AS confirmed_block_count,
                       'unconfirmed'::text AS confirmation_status`,
            [id, input.year, ctx.actorId],
          )
          return onlyRow(rows, 'holiday calendar', id)
        },
        async () => findExistingCalendarYear(input.year),
      ),
    )
  }
}

// ------------------------------------------------------------------------ holiday CRUD

class HolidayRepository extends Repository<HolidayRow> {
  protected readonly table = 'holiday'

  async create(input: CreateHolidayInput, ctx: WriteContext): Promise<HolidayRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withUniqueMapped(
        'holiday',
        async () => {
          const id = ulid()
          const legalEntityId = await readCalendarLegalEntityId(tx, input.calendar_id)
          // `confirmed_at`/`confirmed_by` take their defaults (NULL): a new holiday starts
          // unconfirmed, whatever the calendar's other blocks are — confirmation is earned
          // by an explicit act (POST /holidays/confirm), never inherited.
          await tx.query(
            `INSERT INTO holiday
               (id, calendar_id, date, name_ar, block_id, length_days, day_index, created_by)
             VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8)`,
            [
              id,
              input.calendar_id,
              input.date,
              input.name_ar,
              input.block_id,
              input.length_days,
              input.day_index,
              ctx.actorId,
            ],
          )
          // PD-66: converts WORK days only, leaves `seconds` untouched, and the count on
          // the response is of patterns actually converted — never of patterns whose
          // period merely contains the date.
          await convertPatternDaysToHoliday(tx, legalEntityId, input.date)
          // spec §2.4: the interactive path awaits its own refresh. The conversion above
          // dirtied `pattern_day`, which 0201's trigger enqueued as
          // `(contract, period)` pairs for every contract assigned to an affected pattern
          // on that date — drain them on THIS tx before the request returns, or the caller
          // gets 200 with the stored المطلوب still holding the old number. `ctx` travels
          // through so the classification consumer's run carries the writing actor
          // (P4-FIX-12c).
          await drainRefreshQueue(tx, ctx)
          return await readHolidayRow(tx, id)
        },
        async () => findExistingHoliday(input.calendar_id, input.date),
      ),
    )
  }

  async update(
    id: string,
    input: CreateHolidayInput,
    ctx: WriteContext,
    before: HolidayRow,
  ): Promise<HolidayRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) =>
      withUniqueMapped(
        'holiday',
        async () => {
          const legalEntityId = await readCalendarLegalEntityId(tx, input.calendar_id)
          let previousLegalEntityId: string | null = null
          // The date (or the calendar) may move. Reverting the OLD date's conversion
          // before applying the NEW one keeps the invariant `create()` establishes true
          // after an edit too: exactly the live patterns whose `pattern_day` covers the
          // CURRENT date carry `public_holiday` for this row.
          if (before.date !== input.date || before.calendar_id !== input.calendar_id) {
            const beforeLegalEntityId = await readCalendarLegalEntityId(tx, before.calendar_id)
            previousLegalEntityId = beforeLegalEntityId
            await revertPatternDaysFromHoliday(tx, beforeLegalEntityId, before.date)
          }
          // D7: an edit keeps the block's confirmation exactly as it is. `confirmed_at`/
          // `confirmed_by` are deliberately absent from this SET — only the two explicit
          // actions move them, and a rename is not one of them.
          await tx.query(
            `UPDATE holiday
                SET calendar_id = $2, date = $3::date, name_ar = $4, block_id = $5,
                    length_days = $6, day_index = $7
              WHERE id = $1`,
            [
              id,
              input.calendar_id,
              input.date,
              input.name_ar,
              input.block_id,
              input.length_days,
              input.day_index,
            ],
          )
          await convertPatternDaysToHoliday(tx, legalEntityId, input.date)
          // spec §2.4: both the revert (old date) and the conversion (new date) above
          // dirty `pattern_day`, so one drain after both — same tx — catches whichever
          // (or both) actually moved a day's kind. `ctx` reaches the classification
          // consumer (P4-FIX-12c).
          await drainRefreshQueue(tx, ctx)
          if (previousLegalEntityId !== null) {
            // A PH on a rest cover changes no pattern_day, so the refresh drain alone
            // cannot reclassify the old/new midnight orientations (PD-621). Cover both
            // entity/date pairs after the roster drain; identical scopes collapse to one
            // event when only a same-entity calendar reference changed.
            const scopes = [
              { legalEntityId: previousLegalEntityId, date: before.date },
              { legalEntityId, date: input.date },
            ]
            const seen = new Set<string>()
            for (const scope of scopes) {
              const key = `${scope.legalEntityId}\u0000${scope.date}`
              if (seen.has(key)) continue
              seen.add(key)
              await holidayRecognitionHooks.run({
                tx,
                legalEntityId: scope.legalEntityId,
                holidayId: id,
                date: scope.date,
                ctx,
              })
            }
          }
          return await readHolidayRow(tx, id)
        },
        async () => findExistingHoliday(input.calendar_id, input.date),
      ),
    )
  }

  async setRecognition(
    id: string,
    input: PutHolidayRecognitionInput,
    ctx: WriteContext,
    before: HolidayRow,
  ): Promise<HolidayRow> {
    return this.writeAudited({ ...ctx, action: 'update', before, entityId: id }, async (tx) => {
      // FR-FRI-11's second level. `client_holiday_recognition` keeps exactly the rows a
      // human chose — a contract that never answers keeps NO row (case B7's "silent"
      // contract), which is what lets `list()`'s warning distinguish "answered false"
      // from "never asked".
      for (const recognition of input.recognitions) {
        await tx.query(
          `INSERT INTO client_holiday_recognition
             (commercial_contract_id, holiday_id, recognised, billing_treatment, created_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (commercial_contract_id, holiday_id) DO UPDATE
              SET recognised = EXCLUDED.recognised, billing_treatment = EXCLUDED.billing_treatment`,
          [
            recognition.commercial_contract_id,
            id,
            recognition.recognised,
            recognition.billing_treatment,
            ctx.actorId,
          ],
        )
      }
      // P4-FIX-12c (spec §2.9): a client recognition change is a classification trigger in
      // its own right, and it writes no `pattern_day`, so the refresh queue never sees it —
      // `holiday-hooks.ts` declares the hook point and `operations/classification` registers
      // the consumer at boot (the same shape as the attendance write subscription). Run on
      // THIS tx, after the upserts, so the recognition rows, the audit event and every run
      // the consumer opens commit together.
      await holidayRecognitionHooks.run({
        tx,
        legalEntityId: await readCalendarLegalEntityId(tx, before.calendar_id),
        holidayId: id,
        date: before.date,
        commercialContractIds: input.recognitions.map(
          (recognition) => recognition.commercial_contract_id,
        ),
        ctx,
      })
      return await readHolidayRow(tx, id)
    })
  }

  /** PD-86: `POST /holidays/{id}/archive`. There is no DELETE (INV-10) — the row stays. */
  async archive(id: string, ctx: WriteContext, before: HolidayRow): Promise<HolidayRow> {
    return this.writeAudited({ ...ctx, action: 'archive', before }, async (tx) => {
      if (before.archived_at !== null) {
        // Idempotent: archiving twice is a no-op rather than a second revert of a
        // conversion that already happened once.
        return await readHolidayRow(tx, id)
      }
      const legalEntityId = await readCalendarLegalEntityId(tx, before.calendar_id)
      await tx.query('UPDATE holiday SET archived_at = now() WHERE id = $1 AND archived_at IS NULL', [
        id,
      ])
      await revertPatternDaysFromHoliday(tx, legalEntityId, before.date)
      // spec §2.4: archival reverts pattern_day just as surely as create/update convert
      // it, so it dirties the same queue rows and owes the same drain. `ctx` reaches the
      // classification consumer (P4-FIX-12c).
      await drainRefreshQueue(tx, ctx)
      // A PH on a rest cover changed no pattern day, so the refresh queue has no
      // pair for it. PD-621 still requires both midnight orientations to reclassify.
      await holidayRecognitionHooks.run({ tx, legalEntityId, holidayId: id,
        date: before.date, ctx })
      return await readHolidayRow(tx, id)
    })
  }

  /**
   * `POST /holidays/{id}/unarchive` — the way back from `archive()`, the shape job titles
   * and clients already have (`activate` on the audit trail, `archived_at` cleared). It is
   * the ONLY way back: `holiday_one_per_date` is not a partial unique, so an archived date
   * cannot be re-created either. The payroll effect returns with the row — the same
   * conversion `create()` runs, the same drain — and the block's confirmation stamps come
   * back exactly as they were archived (no silent flips; the audit rows say what happened).
   */
  async unarchive(id: string, ctx: WriteContext, before: HolidayRow): Promise<HolidayRow> {
    return this.writeAudited({ ...ctx, action: 'activate', before }, async (tx) => {
      if (before.archived_at === null) {
        // Idempotent, like archive(): restoring a live row is a no-op, not a second conversion.
        return await readHolidayRow(tx, id)
      }
      const legalEntityId = await readCalendarLegalEntityId(tx, before.calendar_id)
      await tx.query('UPDATE holiday SET archived_at = NULL WHERE id = $1 AND archived_at IS NOT NULL', [id])
      await convertPatternDaysToHoliday(tx, legalEntityId, before.date)
      await drainRefreshQueue(tx, ctx)
      await holidayRecognitionHooks.run({ tx, legalEntityId, holidayId: id,
        date: before.date, ctx })
      return await readHolidayRow(tx, id)
    })
  }

  /**
   * The confirmation write of every member of the blocks that actually MOVE — the service
   * has already resolved the blocks, refused the archived ones, run the paid-payroll lock
   * and dropped the blocks already in the target state. ONE `UPDATE` over every member id
   * so `now()` is a single instant shared by all of them (test «the same `confirmed_at`»),
   * and `writeAuditedMany` writes ONE `audit_event` per ROW with its own `before`/`after`
   * and the actor (D4).
   */
  async setConfirmed(
    before: readonly HolidayRow[],
    confirmed: boolean,
    ctx: WriteContext,
  ): Promise<HolidayRow[]> {
    if (before.length === 0) return []
    const ids = before.map((row) => row.id)
    return await this.writeAuditedMany(
      { ...ctx, action: confirmed ? 'confirm' : 'unconfirm' },
      async (tx) => {
        await tx.query(
          `UPDATE holiday
              SET confirmed_at = CASE WHEN $2::boolean THEN now() ELSE NULL END,
                  confirmed_by = CASE WHEN $2::boolean THEN $3 ELSE NULL END
            WHERE id = ANY($1::text[])`,
          [ids, confirmed, ctx.actorId],
        )
        const written: Array<{ row: HolidayRow; before: Record<string, unknown> }> = []
        for (const previous of before) {
          written.push({
            row: await readHolidayRow(tx, previous.id),
            before: previous as unknown as Record<string, unknown>,
          })
          await holidayRecognitionHooks.run({
            tx,
            legalEntityId: await readCalendarLegalEntityId(tx, previous.calendar_id),
            holidayId: previous.id,
            date: previous.date,
            ctx,
          })
        }
        return written
      },
    )
  }
}

// ------------------------------------------------------------------------- the service

/** One warning per (holiday, commercial contract) with NO `client_holiday_recognition` row. */
type RecognitionWarning = {
  code: 'HolidayRecognitionMissing'
  holiday_id: string
  date: string
  commercial_contract_id: string
  rule_kind: 'billing_recognition'
  resolved_recognised: boolean
  decision: 'DD-8'
}

/**
 * A contract is "affected" by a holiday when it has a live employment contract with an
 * assignment covering the holiday's DATE — on ANY pattern, not only one this holiday
 * happened to convert (FR-BIL-9: an employment contract's commercial contract is its
 * work package's). The recognition question is about the CALENDAR DAY, not about
 * whether that contract's own pattern rests on it: case B7's silent contract is on the
 * eight-hour `M`, which PD-66 leaves resting on 2026-05-29, and it still owes an answer
 * for that day of the block — the warning is about the holiday, not about the
 * conversion. Only a SILENT contract is a gap; one that answered — `recognised = true`
 * or `false` — is not, whatever it answered (case B7's control: «warns about nobody who
 * answered»).
 */
async function missingRecognitionWarnings(
  queryable: Queryable,
  holidayIds: readonly string[],
): Promise<RecognitionWarning[]> {
  if (holidayIds.length === 0) return []
  const { rows } = await queryable.query<{
    holiday_id: string
    date: string
    commercial_contract_id: string
  }>(
    `SELECT DISTINCT h.id AS holiday_id, to_char(h.date, 'YYYY-MM-DD') AS date, cc.id AS commercial_contract_id
       FROM holiday h
       JOIN holiday_calendar hc ON hc.id = h.calendar_id
       JOIN pattern_assignment pa
         ON pa.valid_from <= h.date AND (pa.valid_to IS NULL OR h.date < pa.valid_to)
       JOIN roster_pattern rp
         ON rp.id = pa.roster_pattern_id AND rp.retired_at IS NULL AND rp.legal_entity_id = hc.legal_entity_id
       JOIN employment_contract ec ON ec.id = pa.employment_contract_id
       JOIN work_package wp ON wp.id = ec.work_package_id
       JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
       LEFT JOIN client_holiday_recognition chr
         ON chr.holiday_id = h.id AND chr.commercial_contract_id = cc.id
      WHERE h.id = ANY($1::text[]) AND h.archived_at IS NULL AND chr.commercial_contract_id IS NULL
      ORDER BY h.id, cc.id`,
    [[...holidayIds]],
  )
  return rows.map((row) => ({
    code: 'HolidayRecognitionMissing',
    holiday_id: row.holiday_id,
    date: row.date,
    commercial_contract_id: row.commercial_contract_id,
    // DD-8's shipped default: a holiday listed in the calendar is recognised. DD-8 is
    // still open with customer commercial (spec §1.4), so this is REPORTED, never
    // written — `setRecognition()` is the only writer of `client_holiday_recognition`.
    rule_kind: 'billing_recognition',
    resolved_recognised: true,
    decision: 'DD-8',
  }))
}

/**
 * A block's identity within a calendar (D1): the `block_id` when there is one, the row's
 * own id when there is not — so a `block_id IS NULL` row is a block of one.
 */
function confirmationBlockKey(row: { calendar_id: string; block_id: string | null; id: string }): string {
  return `${row.calendar_id}\u0000${row.block_id ?? row.id}`
}

export class PgHolidayService implements HolidayService {
  private readonly calendarRepo = new HolidayCalendarRepository()
  private readonly holidays = new HolidayRepository()

  async calendars(ctx: ScopeContext, query: ListHolidayCalendarsQuery): Promise<ListResult<HolidayCalendarRow>> {
    // D2: the status is DERIVED, never stored. `block_count` counts DISTINCT
    // `COALESCE(block_id, id)` over the calendar's ACTIVE rows — a six-day Eid run is ONE
    // block, a `block_id IS NULL` row is a block of its own — and `confirmed_block_count`
    // the same over the confirmed ones. `unconfirmed` when nothing is confirmed (including
    // a calendar with no holidays at all), `confirmed` when every block is, `partial`
    // otherwise. Archived rows do not count: an archived block is not a block anybody has
    // to confirm.
    const base = {
      text: `SELECT id, legal_entity_id, year, created_by, created_at::text AS created_at,
                    blocks.block_count, blocks.confirmed_block_count,
                    CASE
                      WHEN blocks.confirmed_block_count = 0 THEN 'unconfirmed'
                      WHEN blocks.confirmed_block_count = blocks.block_count THEN 'confirmed'
                      ELSE 'partial'
                    END AS confirmation_status,
                    (SELECT count(*)::int FROM holiday h
                       WHERE h.calendar_id = holiday_calendar.id AND h.archived_at IS NULL) AS holiday_count
               FROM holiday_calendar
               CROSS JOIN LATERAL (
                 SELECT count(DISTINCT COALESCE(h.block_id, h.id))::int AS block_count,
                        count(DISTINCT CASE WHEN h.confirmed_at IS NOT NULL
                                            THEN COALESCE(h.block_id, h.id) END)::int
                          AS confirmed_block_count
                   FROM holiday h
                  WHERE h.calendar_id = holiday_calendar.id AND h.archived_at IS NULL
               ) AS blocks
              WHERE ($1::int IS NULL OR year = $1)`,
      values: [query.year ?? null],
    }
    const scopedQuery = scoped(base, ctx, { legal_entity: 'legal_entity_id' })
    return await pagedList<HolidayCalendarRow>(appPool(), {
      select: 'calendars.*',
      from: `(${scopedQuery.text}) AS calendars`,
      values: scopedQuery.values,
      orderBy: ['year DESC', 'id'],
      mapRow: (raw) => raw as unknown as HolidayCalendarRow,
      page: pageOf(query),
    })
  }

  async createCalendar(input: CreateHolidayCalendarInput, ctx: WriteContext): Promise<HolidayCalendarRow> {
    return inTransaction(() => this.calendarRepo.create(input, ctx))
  }

  async list(
    ctx: ScopeContext,
    query: ListHolidaysQuery,
  ): Promise<ListResult<HolidayRow> & { warnings: RecognitionWarning[] }> {
    const year = query.year ?? null
    const base = {
      text: `SELECT ${HOLIDAY_COLUMNS}
               FROM holiday h
               JOIN holiday_calendar hc ON hc.id = h.calendar_id
               LEFT JOIN user_account cu ON cu.id = h.confirmed_by
              WHERE ($1::text IS NULL OR h.id = $1)
                AND ($2::int IS NULL OR hc.year = $2)
                AND ($3::text IS NULL OR h.calendar_id = $3)`,
      values: [query.id ?? null, year, query.calendar_id ?? null],
    }
    const scopedQuery = scoped(base, ctx, { legal_entity: 'hc.legal_entity_id' })
    const { rows: holidayIds } = await appPool().query<{ id: string }>(
      `SELECT id FROM (${scopedQuery.text}) AS filtered_holidays`,
      scopedQuery.values,
    )
    const warnings = await missingRecognitionWarnings(
      appPool(),
      holidayIds.map((row) => row.id),
    )
    const result = await pagedList<HolidayRow, HolidayListTotals>(appPool(), {
      select: 'holidays.*',
      from: `(${scopedQuery.text}) AS holidays`,
      values: scopedQuery.values,
      orderBy: ['date ASC', 'day_index ASC', 'id'],
      aggregates: {
        active_count: 'count(*) FILTER (WHERE archived_at IS NULL)',
        warning_pair_count: '0',
        // The row itself exposes affected_pattern_count; use a distinct aggregate alias so
        // pagedList does not strip that row field before mapRow runs.
        affected_pattern_count_total: 'COALESCE(SUM(affected_pattern_count), 0)',
      },
      mapRow: (raw) => raw as unknown as HolidayRow,
      mapTotals: (raw) => ({
        active_count: Number(raw.active_count ?? 0),
        warning_pair_count: warnings.length,
        affected_pattern_count: Number(raw.affected_pattern_count_total ?? 0),
      }),
      page: pageOf(query),
    })
    return { ...result, warnings }
  }

  async create(input: CreateHolidayInput, ctx: WriteContext): Promise<HolidayRow> {
    return await inTransaction(async (tx) => {
      const legalEntityId = await readCalendarLegalEntityId(tx, input.calendar_id)
      await assertHolidayDatesNotProposed(tx, [{ legalEntityId, date: input.date }])
      // D6 applies to a NEW date too: a holiday created inside a month somebody was already
      // paid for would convert that month's `pattern_day` rows and re-classify days the
      // money was computed from. Same lock, same remedy (فروقات / a reopen) — the calendar
      // is not where a paid month gets corrected.
      const impact = await holidayDateImpact(tx, legalEntityId, [input.date])
      if (impact.locked) throw new HolidayInPaidPayroll(impact)
      return await this.holidays.create(input, ctx)
    })
  }

  private async getOrThrow(id: string): Promise<HolidayRow> {
    return await readHolidayRow(appPool(), id)
  }

  /**
   * D6's lock, asked of the block the row is on right now. `payroll_paid` and nothing
   * softer — rosters, classification and an unpaid slip are warned about and recomputed.
   */
  private async assertBlockUnlocked(queryable: Queryable, holidayId: string): Promise<void> {
    const impact = await holidayBlockImpact(queryable, [holidayId])
    if (impact.locked) throw new HolidayInPaidPayroll(impact)
  }

  async update(id: string, input: CreateHolidayInput, ctx: WriteContext): Promise<HolidayRow> {
    const before = await this.getOrThrow(id)
    return await inTransaction(async (tx) => {
      const beforeLegalEntityId = await readCalendarLegalEntityId(tx, before.calendar_id)
      const targetLegalEntityId = await readCalendarLegalEntityId(tx, input.calendar_id)
      await assertHolidayDatesNotProposed(tx, [
        { legalEntityId: beforeLegalEntityId, date: before.date },
        { legalEntityId: targetLegalEntityId, date: input.date },
      ])
      // D6: the CURRENT block, and — when the date or the calendar moves — the NEW date as
      // if it were a one-day block. The money question is about the month the holiday lands
      // in, which may be a different one from the month it is leaving.
      await this.assertBlockUnlocked(tx, before.id)
      if (before.date !== input.date || before.calendar_id !== input.calendar_id) {
        const impact = await holidayDateImpact(tx, targetLegalEntityId, [input.date])
        if (impact.locked) throw new HolidayInPaidPayroll(impact)
      }
      return await this.holidays.update(id, input, ctx, before)
    })
  }

  async setRecognition(
    id: string,
    input: PutHolidayRecognitionInput,
    ctx: WriteContext,
  ): Promise<HolidayRow> {
    const before = await this.getOrThrow(id)
    return inTransaction(async (tx) => {
      await assertHolidayDatesNotProposed(tx, [
        { legalEntityId: await readCalendarLegalEntityId(tx, before.calendar_id), date: before.date },
      ])
      return this.holidays.setRecognition(id, input, ctx, before)
    })
  }

  async archive(id: string, ctx: WriteContext): Promise<HolidayRow> {
    const before = await this.getOrThrow(id)
    return await inTransaction(async (tx) => {
      if (before.archived_at !== null) {
        // Idempotent, and the lock is deliberately NOT asked: archiving an already-archived
        // row is a no-op, and a paid block that was archived before the lock existed must
        // not become un-archivable (D6).
        return await this.holidays.archive(id, ctx, before)
      }
      const legalEntityId = await readCalendarLegalEntityId(tx, before.calendar_id)
      await assertHolidayDatesNotProposed(tx, [{ legalEntityId, date: before.date }])
      await this.assertBlockUnlocked(tx, before.id)
      return await this.holidays.archive(id, ctx, before)
    })
  }

  async unarchive(id: string, ctx: WriteContext): Promise<HolidayRow> {
    const before = await this.getOrThrow(id)
    return await inTransaction(async (tx) => {
      if (before.archived_at !== null) {
        // D6 on the way back: restoring a holiday re-converts its date's pattern days, so a
        // date inside a PAID month is refused exactly as creating one there would be. The
        // row is archived, so the check is by DATE (its block carries no live conversion).
        const legalEntityId = await readCalendarLegalEntityId(tx, before.calendar_id)
        await assertHolidayDatesNotProposed(tx, [{ legalEntityId, date: before.date }])
        const impact = await holidayDateImpact(tx, legalEntityId, [before.date])
        if (impact.locked) throw new HolidayInPaidPayroll(impact)
      }
      return await this.holidays.unarchive(id, ctx, before)
    })
  }

  async confirm(input: HolidayConfirmationInput, ctx: WriteContext): Promise<HolidayConfirmationResponse> {
    return await this.setConfirmation(input, true, ctx)
  }

  async unconfirm(input: HolidayConfirmationInput, ctx: WriteContext): Promise<HolidayConfirmationResponse> {
    return await this.setConfirmation(input, false, ctx)
  }

  /**
   * `POST /holidays/confirm` and `POST /holidays/unconfirm` — the explicit act. Any member
   * id selects its WHOLE block; duplicates within a block are fine; an unknown id is a 404.
   * All-or-nothing inside ONE transaction: a block already in the target state is SKIPPED
   * (no UPDATE, no audit row), an archived block refuses the whole request with 409, and an
   * unconfirm refuses with `HolidayInPaidPayroll` when any selected block is in paid
   * payroll. Confirming is never locked (D6).
   */
  private async setConfirmation(
    input: HolidayConfirmationInput,
    confirmed: boolean,
    ctx: WriteContext,
  ): Promise<HolidayConfirmationResponse> {
    return await inTransaction(async (tx) => {
      const requested = [...new Set(input.holiday_ids)]
      const seeds = (
        await tx.query<ConfirmationBlockRow>(
          `SELECT h.id, h.calendar_id, h.block_id,
                  to_char(h.date, 'YYYY-MM-DD') AS date, h.archived_at::text AS archived_at
             FROM holiday h WHERE h.id = ANY($1::text[])`,
          [requested],
        )
      ).rows
      const found = new Set(seeds.map((row) => row.id))
      const missing = requested.find((id) => !found.has(id))
      if (missing !== undefined) throw new Error(`holiday ${missing} does not exist`)

      const selected = new Set(seeds.map(confirmationBlockKey))
      const blockIds = [
        ...new Set(
          seeds.map((row) => row.block_id).filter((blockId): blockId is string => blockId !== null),
        ),
      ]
      const nullBlockIds = seeds.filter((row) => row.block_id === null).map((row) => row.id)

      const members = (
        await tx.query<ConfirmationBlockRow>(
          `SELECT h.id, h.calendar_id, h.block_id,
                  to_char(h.date, 'YYYY-MM-DD') AS date, h.archived_at::text AS archived_at
             FROM holiday h
            WHERE h.block_id = ANY($1::text[]) OR h.id = ANY($2::text[])
            ORDER BY h.date`,
          [blockIds, nullBlockIds],
        )
      ).rows.filter((row) => selected.has(confirmationBlockKey(row)))

      // D3: an archived block is refused as a whole. A block's members are written
      // together, so any archived member means the block left the editable calendar.
      if (members.some((row) => row.archived_at !== null)) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 409,
          messageAr: 'العطلة مؤرشفة — لا تأكيد ولا إلغاء تأكيد لعطلة مؤرشفة',
          messageEn: 'the holiday block is archived; an archived block can be neither confirmed nor unconfirmed',
          details: { holiday_ids: requested },
        })
      }

      const memberIdsByBlock = new Map<string, string[]>()
      for (const row of members) {
        const key = confirmationBlockKey(row)
        const held = memberIdsByBlock.get(key)
        if (held) held.push(row.id)
        else memberIdsByBlock.set(key, [row.id])
      }

      const current = new Map<string, HolidayRow>()
      for (const row of members) current.set(row.id, await readHolidayRow(tx, row.id))

      const changedBlocks: string[][] = []
      for (const ids of memberIdsByBlock.values()) {
        const isConfirmed = ids.every((id) => (current.get(id)?.confirmed_at ?? null) !== null)
        if (confirmed === isConfirmed) continue
        if (!confirmed) {
          // D6: unconfirming is locked by paid payroll, every selected block, before any
          // write — confirming is never refused by it.
          const impact = await holidayBlockImpact(tx, ids)
          if (impact.locked) throw new HolidayInPaidPayroll(impact)
        }
        changedBlocks.push(ids)
      }

      const before: HolidayRow[] = []
      for (const ids of changedBlocks) {
        for (const id of ids) {
          const row = current.get(id)
          if (row) before.push(row)
        }
      }
      const affectedDates = []
      for (const row of before) {
        affectedDates.push({
          legalEntityId: await readCalendarLegalEntityId(tx, row.calendar_id),
          date: row.date,
        })
      }
      await assertHolidayDatesNotProposed(tx, affectedDates)
      await this.holidays.setConfirmed(before, confirmed, ctx)

      const after = new Map(current)
      for (const row of before) after.set(row.id, await readHolidayRow(tx, row.id))

      const rows = members
        .map((row) => after.get(row.id))
        .filter((row): row is HolidayRow => row !== undefined)
        .toSorted(
          (a, b) => a.date.localeCompare(b.date) || a.day_index - b.day_index || a.id.localeCompare(b.id),
        )
      return { rows }
    })
  }

  /**
   * `GET /holidays/{id}/impact` — the WHOLE block of `{id}`, live. Tenancy first: a holiday
   * outside the caller's `data_scope` is a holiday that does not exist (404), never a 403.
   */
  async impact(id: string, ctx: ScopeContext): Promise<HolidayImpact> {
    const base = {
      text: `SELECT h.id FROM holiday h JOIN holiday_calendar hc ON hc.id = h.calendar_id
              WHERE h.id = $1`,
      values: [id],
    }
    const scopedQuery = scoped(base, ctx, { legal_entity: 'hc.legal_entity_id' })
    const { rows } = await appPool().query(scopedQuery.text, scopedQuery.values)
    if (rows.length === 0) throw new Error(`holiday ${id} does not exist`)
    return await holidayBlockImpact(appPool(), [id])
  }

  /**
   * `GET /holidays/impact?calendar_id=&dates=` — the dates as a would-be block. Tenancy the
   * same way: a calendar outside the caller's scope does not exist (404).
   */
  async dateImpact(query: HolidayDateImpactQuery, ctx: ScopeContext): Promise<HolidayImpact> {
    const base = {
      text: `SELECT hc.legal_entity_id FROM holiday_calendar hc WHERE hc.id = $1`,
      values: [query.calendar_id],
    }
    const scopedQuery = scoped(base, ctx, { legal_entity: 'hc.legal_entity_id' })
    const { rows } = await appPool().query<{ legal_entity_id: string }>(scopedQuery.text, scopedQuery.values)
    const calendar = rows[0]
    if (!calendar) throw new Error(`holiday calendar ${query.calendar_id} does not exist`)
    return await holidayDateImpact(appPool(), calendar.legal_entity_id, query.dates)
  }
}

/** One holiday row as the confirmation path needs it before the full row is read. */
type ConfirmationBlockRow = {
  id: string
  calendar_id: string
  block_id: string | null
  date: string
  archived_at: string | null
}
