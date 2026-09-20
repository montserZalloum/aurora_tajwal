import { ulid } from 'ulid'
import type {
  CreateHolidayCalendarInput,
  CreateHolidayInput,
  HolidayListTotals,
  HolidayCalendarRow,
  HolidayRow,
  ListHolidayCalendarsQuery,
  ListHolidaysQuery,
  PutHolidayRecognitionInput,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import {
  convertPatternDaysToHoliday,
  onlyRow,
  revertPatternDaysFromHoliday,
  withUniqueMapped,
  type Queryable,
} from './calendar-support.js'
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
  h.name_ar, h.block_id, h.length_days, h.day_index, h.unconfirmed,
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
    `SELECT ${HOLIDAY_COLUMNS} FROM holiday h JOIN holiday_calendar hc ON hc.id = h.calendar_id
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
            `INSERT INTO holiday_calendar (id, year, unconfirmed, created_by)
             VALUES ($1, $2, $3, $4)
             RETURNING id, legal_entity_id, year, unconfirmed, created_by,
                       created_at::text AS created_at, 0 AS holiday_count`,
            [id, input.year, input.unconfirmed, ctx.actorId],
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
          await tx.query(
            `INSERT INTO holiday
               (id, calendar_id, date, name_ar, block_id, length_days, day_index, unconfirmed, created_by)
             VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9)`,
            [
              id,
              input.calendar_id,
              input.date,
              input.name_ar,
              input.block_id,
              input.length_days,
              input.day_index,
              input.unconfirmed,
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
          // The date (or the calendar) may move. Reverting the OLD date's conversion
          // before applying the NEW one keeps the invariant `create()` establishes true
          // after an edit too: exactly the live patterns whose `pattern_day` covers the
          // CURRENT date carry `public_holiday` for this row.
          if (before.date !== input.date || before.calendar_id !== input.calendar_id) {
            const beforeLegalEntityId = await readCalendarLegalEntityId(tx, before.calendar_id)
            await revertPatternDaysFromHoliday(tx, beforeLegalEntityId, before.date)
          }
          await tx.query(
            `UPDATE holiday
                SET calendar_id = $2, date = $3::date, name_ar = $4, block_id = $5,
                    length_days = $6, day_index = $7, unconfirmed = $8
              WHERE id = $1`,
            [
              id,
              input.calendar_id,
              input.date,
              input.name_ar,
              input.block_id,
              input.length_days,
              input.day_index,
              input.unconfirmed,
            ],
          )
          await convertPatternDaysToHoliday(tx, legalEntityId, input.date)
          // spec §2.4: both the revert (old date) and the conversion (new date) above
          // dirty `pattern_day`, so one drain after both — same tx — catches whichever
          // (or both) actually moved a day's kind. `ctx` reaches the classification
          // consumer (P4-FIX-12c).
          await drainRefreshQueue(tx, ctx)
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
      return await readHolidayRow(tx, id)
    })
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

export class PgHolidayService implements HolidayService {
  private readonly calendarRepo = new HolidayCalendarRepository()
  private readonly holidays = new HolidayRepository()

  async calendars(ctx: ScopeContext, query: ListHolidayCalendarsQuery): Promise<ListResult<HolidayCalendarRow>> {
    const base = {
      text: `SELECT id, legal_entity_id, year, unconfirmed, created_by, created_at::text AS created_at,
                    (SELECT count(*)::int FROM holiday h
                       WHERE h.calendar_id = holiday_calendar.id AND h.archived_at IS NULL) AS holiday_count
               FROM holiday_calendar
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
    return inTransaction(() => this.holidays.create(input, ctx))
  }

  private async getOrThrow(id: string): Promise<HolidayRow> {
    return await readHolidayRow(appPool(), id)
  }

  async update(id: string, input: CreateHolidayInput, ctx: WriteContext): Promise<HolidayRow> {
    const before = await this.getOrThrow(id)
    return inTransaction(() => this.holidays.update(id, input, ctx, before))
  }

  async setRecognition(
    id: string,
    input: PutHolidayRecognitionInput,
    ctx: WriteContext,
  ): Promise<HolidayRow> {
    const before = await this.getOrThrow(id)
    return inTransaction(() => this.holidays.setRecognition(id, input, ctx, before))
  }

  async archive(id: string, ctx: WriteContext): Promise<HolidayRow> {
    const before = await this.getOrThrow(id)
    return inTransaction(() => this.holidays.archive(id, ctx, before))
  }
}
