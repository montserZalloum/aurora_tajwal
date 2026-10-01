import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type PatternListTotals,
  type CreatePatternInput,
  type DuplicateCandidate,
  type ListPatternsQuery,
  type PatternDayRow,
  type PatternRow,
  type PutPatternDaysInput,
  type SliceInput,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import {
  assertLockedRosterUnchanged,
  snapshotLockedRoster,
  type ChangedRange,
  type LockedSnapshot,
} from './assignment-governance.js'
import { findDuplicateCandidates } from './dedup.js'
import type { ListResult, PatternService } from './index.js'
import { convertPatternHolidays } from './calendar-support.js'
import { drainRefreshQueue } from './projections/drain.js'
import { assertDepartmentOfSite, scopeRefusal } from './scope-support.js'
import {
  PATTERN_SCOPE_COLUMNS,
  listWindow,
  periodStartOf,
  readPatternRowOrThrow,
  readScopedPatternRowOrThrow,
} from './pattern-support.js'

/**
 * `roster_pattern` and `pattern_day` (BR-14, PD-84, PD-85, FR-ROS-9, phase-2 spec §1.2,
 * §2.7, migrations 0200 and 0202). Shape copied from `kernel/org/department.{service,
 * controller}.ts` + `platform/db/repository.ts`: a `Repository` subclass for the audited
 * writes, a plain service class for reads and orchestration, one factory in
 * `pattern.factories.ts`.
 *
 * **BR-14 is enforced twice, deliberately.** `pattern-support.ts`'s
 * `parseListPatternsQuery` refuses a `GET /patterns` with no `period` before this file
 * ever runs a query (`422 PatternScopeRequired`) — and `roster_pattern_identity_live`
 * (migration 0200/0202) refuses a duplicate `(legal_entity, site, department, code,
 * period_kind, period_start)` row before `create()`/`update()` ever commit one. Neither
 * mechanism trusts the other: an API-level check with no matching constraint is a promise
 * the database does not keep, and a constraint with no API-level check is a 500 the caller
 * cannot act on.
 *
 * **Every list column is CTX-scoped** (`scoped()`, `PATTERN_SCOPE_COLUMNS`) — the
 * mandatory data-scope predicate CONVENTIONS §4 requires on every operations read — on
 * top of, and separate from, the `site`/`department`/`period` QUERY filters BR-14 asks
 * for. The two are not the same thing: a context that grants no scope narrows to zero
 * rows (`scoped()` fails closed); a query with no `site` simply does not filter on it.
 */

// ------------------------------------------------------------------- the LIST query
//
// Aggregates `period_seconds`/`work_days`/`rest_days`/`boundary_split_days` over the
// QUERIED month window — never the pattern's whole `period_start`…`period_end` — because a
// yearly plan and a monthly slice can legally share a `period_start` (PD-84) and a list
// answering one query month has to report that month's own numbers for each of them.

const LIST_COLUMNS = `
  rp.id, rp.legal_entity_id, rp.scope_site_id, rp.scope_department_id, rp.code,
  rp.name_ar, rp.name_en, rp.period_kind,
  rp.period_start::text AS period_start, rp.period_end::text AS period_end,
  rp.generated_from_cycle_id, rp.generator_version, rp.crew_offset,
  rp.sliced_from_pattern_id, rp.authored, rp.person_id, rp.dedup_of_pattern_id,
  COALESCE(agg.period_seconds, 0)::int AS period_seconds,
  COALESCE(agg.work_days, 0)::int AS work_days,
  COALESCE(agg.rest_days, 0)::int AS rest_days,
  COALESCE(agg.boundary_split_days, 0)::int AS boundary_split_days,
  rp.retired_at::text AS retired_at, rp.created_by, rp.created_at::text AS created_at
`

const LIST_AGGREGATE_JOIN = `
  LEFT JOIN LATERAL (
    SELECT SUM(pd.seconds)::int AS period_seconds,
           COUNT(*) FILTER (WHERE pd.day_kind = 'work')::int AS work_days,
           COUNT(*) FILTER (WHERE pd.day_kind = 'rest')::int AS rest_days,
           COUNT(*) FILTER (WHERE pd.boundary_split)::int AS boundary_split_days
      FROM pattern_day pd
     WHERE pd.roster_pattern_id = rp.id AND pd.date >= $2::date AND pd.date < $3::date
  ) agg ON true
`

class PatternRepository extends Repository<PatternRow> {
  protected readonly table = 'roster_pattern'

  async create(input: CreatePatternInput, ctx: WriteContext): Promise<PatternRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      await tx.query(
        `INSERT INTO roster_pattern
           (id, scope_site_id, scope_department_id, code, name_ar, name_en, period_kind,
            period_start, period_end, person_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11)`,
        [
          id,
          input.scope_site_id,
          input.scope_department_id,
          input.code,
          input.name_ar,
          input.name_en,
          input.period_kind,
          input.period_start,
          input.period_end,
          input.person_id,
          ctx.actorId,
        ],
      )
      return await readPatternRowOrThrow(tx, id)
    })
  }

  async update(id: string, input: CreatePatternInput, ctx: WriteContext, before: PatternRow): Promise<PatternRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      await tx.query(
        `UPDATE roster_pattern
            SET scope_site_id = $2, scope_department_id = $3, code = $4, name_ar = $5,
                name_en = $6, period_kind = $7, period_start = $8::date, period_end = $9::date,
                person_id = $10
          WHERE id = $1`,
        [
          id,
          input.scope_site_id,
          input.scope_department_id,
          input.code,
          input.name_ar,
          input.name_en,
          input.period_kind,
          input.period_start,
          input.period_end,
          input.person_id,
        ],
      )
      return await readPatternRowOrThrow(tx, id)
    })
  }

  /**
   * FR-ROS-9: sets ONE column and moves nothing else. No assignment is touched — the
   * finder proposes, a person decides, and this write is the note, not a merge.
   */
  async markDuplicateOf(
    id: string,
    otherId: string,
    ctx: WriteContext,
    before: PatternRow,
  ): Promise<PatternRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      await tx.query('UPDATE roster_pattern SET dedup_of_pattern_id = $2 WHERE id = $1', [id, otherId])
      return await readPatternRowOrThrow(tx, id)
    })
  }

  /** Authored patterns only — the service's caller already refused a generated one. */
  async putDays(
    id: string,
    input: PutPatternDaysInput,
    ctx: WriteContext,
    before: PatternRow,
  ): Promise<PatternRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      await tx.query(
        `INSERT INTO pattern_day (roster_pattern_id, date, day_kind, seconds, shift_type_id)
         SELECT $1, d.date::date, d.day_kind, d.seconds::int, d.shift_type_id
           FROM jsonb_to_recordset($2::jsonb)
                AS d(date text, day_kind text, seconds int, shift_type_id text)
         ON CONFLICT (roster_pattern_id, date) DO UPDATE
            SET day_kind = EXCLUDED.day_kind, seconds = EXCLUDED.seconds,
                shift_type_id = EXCLUDED.shift_type_id, boundary_split = false, boundary_role = NULL`,
        [
          id,
          JSON.stringify(
            input.days.map((day) => ({
              date: day.date,
              day_kind: day.day_kind,
              seconds: day.seconds,
              shift_type_id: day.shift_type_id,
            })),
          ),
        ],
      )
      // G-04: a `work` day written onto an active holiday is converted exactly as it would
      // have been had the holiday arrived second — the holiday is binding (PD-66).
      await convertPatternHolidays(tx, id)
      return await readPatternRowOrThrow(tx, id)
    })
  }
}

/**
 * PD-503. A generated pattern's scope is its cycle's (`generator/yearly-plan.ts`) — moving
 * it alone would make the next generation file a second pattern in the old scope. An
 * authored pattern may move only where every segment already filed under it still fits: the
 * assignment trigger (0311) judges a segment when it is written, not when its pattern moves.
 */
async function assertScopeChangeAllowed(before: PatternRow, input: CreatePatternInput): Promise<void> {
  if (before.scope_site_id === input.scope_site_id && before.scope_department_id === input.scope_department_id) return
  if (before.generated_from_cycle_id !== null) {
    throw scopeRefusal(
      'generated_pattern_scope',
      `pattern ${before.id} is generated from cycle ${before.generated_from_cycle_id}; its scope is the cycle's`,
      'نطاق النمط المولَّد هو نطاق دورته — غيِّر الدورة أو أنشئ دورة جديدة',
    )
  }
  const { rows } = await appPool().query(
    `SELECT 1
       FROM pattern_assignment pa
       JOIN employment_contract ec ON ec.id = pa.employment_contract_id
      WHERE pa.roster_pattern_id = $1
        AND (ec.site_id <> $2 OR ($3::text IS NOT NULL AND pa.department_id IS DISTINCT FROM $3))
      LIMIT 1`,
    [before.id, input.scope_site_id, input.scope_department_id],
  )
  if (rows.length > 0) {
    throw scopeRefusal(
      'pattern_scope_in_use',
      `pattern ${before.id} has segments that would no longer fit the new scope`,
      'لا يمكن تغيير نطاق النمط — مُسنَد لموظفين لا يناسبهم النطاق الجديد',
    )
  }
}

/** The edited dates whose pattern has a live assignment, read before the write. */
async function assignedContractsOnPatternDates(
  tx: import('../../platform/db/tx.js').Tx,
  patternId: string,
  dates: readonly string[],
): Promise<string[]> {
  if (dates.length === 0) return []
  const { rows } = await tx.query<{ employment_contract_id: string }>(
    `SELECT DISTINCT pa.employment_contract_id
       FROM pattern_assignment pa
      WHERE pa.roster_pattern_id = $1
        AND EXISTS (
          SELECT 1
            FROM unnest($2::date[]) AS edited(date)
           WHERE pa.valid_from <= edited.date
             AND (pa.valid_to IS NULL OR edited.date < pa.valid_to)
        )
      ORDER BY pa.employment_contract_id`,
    [patternId, dates],
  )
  return rows.map((row) => row.employment_contract_id)
}

function dayAfter(date: string): string {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

export class PgPatternService implements PatternService {
  private readonly repo = new PatternRepository()

  /**
   * BR-14: `query.period` is already validated mandatory by `parseListPatternsQuery`.
   *
   * A pattern is listed in every month its `period_start`…`period_end` (inclusive)
   * overlaps, not only in the month it starts on the 1st of: a monthly slice generated
   * from 2026-09-23 to 2026-10-23 answers both 2026-09 and 2026-10, with each month's own
   * totals (`LIST_AGGREGATE_JOIN`). Identity is unchanged — it is still the row's own
   * `period_start`, which the unique index keys on. `period_to` widens the window to a
   * range of months, or to every month from `period` on (`open`) — the patterns an
   * open-ended assignment may use (G-09); the totals then cover that whole window.
   *
   * `department` answers «the patterns this department may use» (PD-503): its own and the
   * site-wide ones of its site — never another department's.
   */
  async list(ctx: ScopeContext, query: ListPatternsQuery): Promise<ListResult<PatternRow>> {
    const periodStart = periodStartOf(query.period)
    const { start, end } = listWindow(query.period, query.period_to)

    const base = scoped(
      {
        text: `SELECT ${LIST_COLUMNS}
                 FROM roster_pattern rp
                 ${LIST_AGGREGATE_JOIN}
                WHERE rp.period_start < $3::date AND rp.period_end >= $1::date
                  AND ($4::text IS NULL OR rp.scope_site_id = $4)
                  AND ($5::text IS NULL OR rp.scope_department_id = $5
                       OR (rp.scope_department_id IS NULL
                           AND rp.scope_site_id = (SELECT d.site_id FROM department d WHERE d.id = $5)))
                  AND ($6::text IS NULL OR rp.person_id = $6)
                  AND (rp.retired_at IS NULL OR $7::boolean)`,
        values: [
          periodStart,
          start,
          end,
          query.site ?? null,
          query.department ?? null,
          query.person ?? null,
          query.include_retired,
        ],
      },
      ctx,
      PATTERN_SCOPE_COLUMNS,
    )
    return await pagedList<PatternRow, PatternListTotals>(appPool(), {
      select: 'patterns.*',
      from: `(${base.text}) AS patterns`,
      values: base.values,
      orderBy: ['scope_site_id ASC', 'code ASC', 'period_start ASC', 'id'],
      aggregates: {
        generated_count: 'COUNT(*) FILTER (WHERE generated_from_cycle_id IS NOT NULL)',
        personal_count: 'COUNT(*) FILTER (WHERE person_id IS NOT NULL)',
        period_seconds_total: 'COALESCE(SUM(period_seconds), 0)',
      },
      mapRow: (raw) => raw as unknown as PatternRow,
      mapTotals: (raw) => ({
        generated_count: Number(raw.generated_count ?? 0),
        personal_count: Number(raw.personal_count ?? 0),
        period_seconds_total: Number(raw.period_seconds_total ?? 0),
      }),
      page: pageOf(query),
    })
  }

  async get(id: string, ctx: ScopeContext): Promise<PatternRow> {
    return await readScopedPatternRowOrThrow(id, ctx)
  }

  async create(input: CreatePatternInput, ctx: WriteContext): Promise<PatternRow> {
    await assertDepartmentOfSite(input.scope_site_id, input.scope_department_id)
    return await inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: CreatePatternInput, ctx: WriteContext): Promise<PatternRow> {
    const before = await readPatternRowOrThrow(appPool(), id)
    await assertDepartmentOfSite(input.scope_site_id, input.scope_department_id)
    await assertScopeChangeAllowed(before, input)
    return await inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async days(
    id: string,
    ctx: ScopeContext,
    range?: { from?: string; to?: string },
  ): Promise<PatternDayRow[]> {
    // 404s (and scopes) the same way `get()` does — a range over a pattern outside the
    // caller's scope is not a smaller answer, it is no answer.
    await readScopedPatternRowOrThrow(id, ctx)

    const conditions = ['roster_pattern_id = $1']
    const values: unknown[] = [id]
    if (range?.from) {
      values.push(range.from)
      conditions.push(`date >= $${values.length}::date`)
    }
    if (range?.to) {
      values.push(range.to)
      conditions.push(`date < $${values.length}::date`)
    }
    const { rows } = await appPool().query<PatternDayRow>(
      `SELECT roster_pattern_id, date::text AS date, day_kind, seconds,
              shift_type_id, boundary_split, boundary_role
         FROM pattern_day
        WHERE ${conditions.join(' AND ')}
        ORDER BY date`,
      values,
    )
    return rows
  }

  /** Authored patterns only — a generated pattern's days are `409 GeneratedPattern`. */
  async putDays(id: string, input: PutPatternDaysInput, ctx: WriteContext): Promise<PatternDayRow[]> {
    const before = await readPatternRowOrThrow(appPool(), id)
    if (!before.authored) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.GeneratedPattern,
        status: 409,
        messageAr: `النمط ${before.name_ar} مولَّد من دورة ولا يمكن تعديل أيامه مباشرة`,
        messageEn:
          `pattern ${before.name_ar} is generated from a cycle; editing its days would let it disagree ` +
          'with the cycle that produced it — regenerate, or author a pattern of your own ' +
          '(409 GeneratedPattern)',
        details: { pattern_id: id },
      })
    }
    return await inTransaction(async (tx) => {
      // Classification freshness (30 Sep 2026): 0201 already enqueues the changed
      // contract-months, so snapshot the assigned contracts' locked roster dates before
      // writing and let the shared governance assertion compare the effective picture after.
      const dates = [...new Set(input.days.map((day) => day.date))].toSorted()
      const contracts = await assignedContractsOnPatternDates(tx, id, dates)
      const range: Omit<ChangedRange, 'contractId'> | null = dates.length === 0
        ? null
        : { from: dates[0]!, to: dayAfter(dates.at(-1)!) }
      const locked = new Map<string, LockedSnapshot>()
      if (range) {
        for (const contractId of contracts) {
          locked.set(
            contractId,
            await snapshotLockedRoster(tx, { contractId, ...range }),
          )
        }
      }

      await this.repo.putDays(id, input, ctx, before)
      if (range) {
        for (const contractId of contracts) {
          const snapshot = locked.get(contractId)
          if (snapshot) await assertLockedRosterUnchanged(tx, { contractId, ...range }, snapshot)
        }
      }
      // 0201 enqueues the live assignments that actually use this pattern/date. Consume
      // those pairs here, on the editor's transaction and actor, after holiday conversion.
      await drainRefreshQueue(tx, ctx)
      const { rows } = await tx.query<PatternDayRow>(
        `SELECT roster_pattern_id, date::text AS date, day_kind, seconds,
                shift_type_id, boundary_split, boundary_role
           FROM pattern_day
          WHERE roster_pattern_id = $1
          ORDER BY date`,
        [id],
      )
      return rows
    })
  }

  /**
   * Owned by P2-T04 (`index.ts`'s `sliceYearlyPlan`, and the `rostering-generator.module.ts`
   * controller that calls it): both are patterns with BR-14 identity, and the generator is
   * what turns a yearly plan into its monthly slices. This interface method exists because
   * `PatternService` declares it; it is not reachable from any route this module registers
   * (`POST /patterns/{id}/slices` is T04's route, not this controller's).
   */
  async slices(_id: string, _input: SliceInput, _ctx: WriteContext): Promise<PatternRow[]> {
    throw new Error(
      'PatternService.slices is not implemented yet — P2-T04 owns it (rostering-generator.module.ts)',
    )
  }

  /** FR-ROS-9: the finder. Read-only — see `dedup.ts`. */
  async duplicates(
    ctx: ScopeContext,
    query: { site?: string; period: string },
  ): Promise<DuplicateCandidate[]> {
    return await findDuplicateCandidates(ctx, query)
  }

  /**
   * FR-ROS-9's write half: sets `dedup_of_pattern_id` and nothing else. No code in
   * `DomainErrorCode` names "a pattern marked a duplicate of itself" — the CHECK
   * `roster_pattern_not_its_own_duplicate` (migration 0200) is the real refusal, and this
   * pre-check exists only so the answer is the one error envelope instead of a bubbled-up
   * `23514`.
   */
  async markDuplicateOf(id: string, otherId: string, ctx: WriteContext): Promise<PatternRow> {
    if (id === otherId) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'لا يمكن تعليم النمط كنسخة عن نفسه',
        messageEn: `pattern ${id} cannot be marked a duplicate of itself — a duplicate of one is a cycle of one`,
        details: {
          fields: [
            {
              path: 'other',
              code: 'self_reference',
              message_en: 'a pattern cannot be marked a duplicate of itself',
              message_ar: 'لا يمكن تعليم النمط كنسخة عن نفسه',
            },
          ],
        },
      })
    }
    const before = await readPatternRowOrThrow(appPool(), id)
    return await inTransaction(() => this.repo.markDuplicateOf(id, otherId, ctx, before))
  }
}
