import { ulid } from 'ulid'
import type {
  CreateSpecialPeriodInput,
  ListSpecialPeriodsQuery,
  SpecialPeriodListTotals,
  SpecialPeriodRow,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { frozenPeriodError } from '../../platform/periods/frozen-periods.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { onlyRow, withSpecialPeriodOverlapMapped, type Queryable } from './calendar-support.js'
import type { ListResult, SpecialPeriodService } from './index.js'
import { drainRefreshQueue } from './projections/drain.js'

/**
 * `special_period_adjustment` (FR-ROS-5a, BR-17, PD-9; phase-2 spec §1.4, §2.5; migration
 * 0200/0202; gate.md §2, §2a).
 *
 * A WINDOW, NOT A MONTH (PD-9). `[valid_from, valid_to)`, half-open like every other
 * dated table (PD-64) — Ramadan 2026 is `[2026-02-18, 2026-03-20)` and covers 19 March.
 * A window may start and end mid-month and cross a month boundary; `periods_touched`
 * (this file's own addition to the row, `months_in_range()`, migration 0201) is R-8's
 * month strip and the reason a `special_month_adjustment(month)` row could never have
 * represented one Ramadan spanning two different hour regimes in the SAME month.
 *
 * AT MOST ONE PER DAY, BY A TRIGGER (PD-83). The table's own EXCLUDE does not make an
 * all-patterns window (`roster_pattern_id IS NULL`) collide with a per-pattern one over
 * the same days — `special_period_at_most_one_per_day()` (migration 0202) does, and
 * both it and the EXCLUDE raise `23P01`, which `withSpecialPeriodOverlapMapped`
 * (`calendar-support.ts`) translates into ONE `409 SpecialPeriodOverlap` naming the
 * conflicting window.
 *
 * The payroll/billing face RESOLUTION itself (FR-ROS-5a(c), PD-62) lives in
 * `special-period.ts`'s `applySpecialPeriod` — a pure function this service does not
 * need and does not import, because nothing this file's own endpoints do (create,
 * update, list) ever applies a window to a day. That is the projection walk's job
 * (P2-T09, `GET /required-hours`); this file only stores and lists the windows the walk
 * will read.
 */

const SPECIAL_PERIOD_COLUMNS = `
  spa.id, spa.legal_entity_id, spa.scope_kind, spa.scope_ref,
  spa.valid_from::text AS valid_from, spa.valid_to::text AS valid_to,
  spa.roster_pattern_id, rp.code AS roster_pattern_code, rp.name_ar AS roster_pattern_name_ar,
  spa.adjust_kind, spa.adjust_value::text AS adjust_value,
  spa.billing_adjust_kind, spa.billing_adjust_value::text AS billing_adjust_value,
  spa.name_ar, spa.reason, spa.unconfirmed,
  COALESCE(
    (SELECT array_agg(m ORDER BY m) FROM months_in_range(spa.valid_from, spa.valid_to - 1) AS m),
    '{}'
  ) AS periods_touched,
  spa.created_by, spa.created_at::text AS created_at, spa.archived_at::text AS archived_at`

type SpecialPeriodImpactScope = Pick<
  CreateSpecialPeriodInput,
  'scope_kind' | 'scope_ref' | 'roster_pattern_id' | 'valid_from' | 'valid_to'
>

/**
 * Classification freshness (30 Sep 2026): special-period windows change required hours
 * for rostered contract-days in their scope. Resolve the affected contracts from the same
 * scope dimensions as the projection (legal entity, client, effective site or contract department),
 * then refuse if any day in the half-open window touches a frozen department-month.
 */
async function assertSpecialPeriodWindowWritable(tx: Tx, scope: SpecialPeriodImpactScope): Promise<void> {
  const { rows } = await tx.query<{
    id: string
    department_id: string
    year_month: string
    status: 'proposed' | 'closed'
  }>(
    `WITH frozen_days AS (
       SELECT ap.id AS period_id, trim(ap.year_month) AS year_month, ap.status,
              ec.id AS contract_id, ec.legal_entity_id, ec.department_id,
              days.roster_date::date AS roster_date
         FROM accounting_period ap
         JOIN employment_contract ec ON ec.department_id = ap.department_id
         CROSS JOIN LATERAL (
           SELECT to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD') AS month_start
         ) month
         CROSS JOIN LATERAL generate_series(
           GREATEST(month.month_start, $4::date, ec.effective_from)::timestamp,
           LEAST(
             (month.month_start + interval '1 month' - interval '1 day')::date,
             $5::date - 1,
             COALESCE(ec.effective_to - 1,
               (month.month_start + interval '1 month' - interval '1 day')::date)
           )::timestamp,
           interval '1 day'
         ) AS days(roster_date)
        WHERE ap.status IN ('proposed', 'closed')
          AND month.month_start < $5::date
          AND month.month_start + interval '1 month' > $4::date
     ), resolved_days AS (
       -- Mirror rostering_projection_walk: a transition override supplies this day's pattern
       -- and site; only a day without one falls through to its dated assignment.
       SELECT fd.*,
              COALESCE(tdo.incoming_pattern_id, pa.roster_pattern_id) AS resolved_pattern_id,
              COALESCE(override_pattern.scope_site_id, segment_pattern.scope_site_id)
                AS resolved_site_id
         FROM frozen_days fd
         LEFT JOIN transition_day_override tdo
           ON tdo.employment_contract_id = fd.contract_id AND tdo.date = fd.roster_date
         LEFT JOIN roster_pattern override_pattern ON override_pattern.id = tdo.incoming_pattern_id
         LEFT JOIN pattern_assignment pa
           ON tdo.employment_contract_id IS NULL
          AND pa.employment_contract_id = fd.contract_id
          AND pa.valid_from <= fd.roster_date
          AND (pa.valid_to IS NULL OR fd.roster_date < pa.valid_to)
         LEFT JOIN roster_pattern segment_pattern ON segment_pattern.id = pa.roster_pattern_id
     )
     SELECT r.period_id AS id, r.department_id, r.year_month, r.status
       FROM resolved_days r
       LEFT JOIN site effective_site ON effective_site.id = r.resolved_site_id
      WHERE r.resolved_pattern_id IS NOT NULL
        AND ($3::text IS NULL OR r.resolved_pattern_id = $3)
        AND (
             ($1 = 'legal_entity' AND r.legal_entity_id = $2)
          OR ($1 = 'client' AND effective_site.client_id = $2)
          OR ($1 = 'site' AND r.resolved_site_id = $2)
          OR ($1 = 'department' AND r.department_id = $2)
        )
      ORDER BY r.year_month, CASE r.status WHEN 'proposed' THEN 0 ELSE 1 END, r.department_id
      LIMIT 1`,
    [scope.scope_kind, scope.scope_ref, scope.roster_pattern_id, scope.valid_from, scope.valid_to],
  )
  const first = rows[0]
  if (first) {
    throw frozenPeriodError({
      id: first.id,
      departmentId: first.department_id,
      yearMonth: first.year_month,
      status: first.status,
    })
  }
}

async function readSpecialPeriodRow(queryable: Queryable, id: string): Promise<SpecialPeriodRow> {
  const { rows } = await queryable.query<SpecialPeriodRow>(
    `SELECT ${SPECIAL_PERIOD_COLUMNS}
       FROM special_period_adjustment spa
       LEFT JOIN roster_pattern rp ON rp.id = spa.roster_pattern_id
      WHERE spa.id = $1`,
    [id],
  )
  return onlyRow(rows, 'special period', id)
}

class SpecialPeriodRepository extends Repository<SpecialPeriodRow> {
  protected readonly table = 'special_period_adjustment'

  async create(input: CreateSpecialPeriodInput, ctx: WriteContext): Promise<SpecialPeriodRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withSpecialPeriodOverlapMapped(
        async () => {
          await assertSpecialPeriodWindowWritable(tx, input)
          const id = ulid()
          await tx.query(
            `INSERT INTO special_period_adjustment
               (id, scope_kind, scope_ref, valid_from, valid_to, roster_pattern_id, adjust_kind,
                adjust_value, billing_adjust_kind, billing_adjust_value, name_ar, reason,
                unconfirmed, created_by)
             VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8::numeric, $9, $10::numeric, $11,
                     $12, $13, $14)`,
            [
              id,
              input.scope_kind,
              input.scope_ref,
              input.valid_from,
              input.valid_to,
              input.roster_pattern_id,
              input.adjust_kind,
              input.adjust_value,
              input.billing_adjust_kind,
              input.billing_adjust_value,
              input.name_ar,
              input.reason,
              input.unconfirmed,
              ctx.actorId,
            ],
          )
          // spec §2.4: 0201's trigger enqueues `(contract, period)` for every assignment
          // whose pattern falls inside this window's scope — drain on this tx before the
          // request returns, same as the holiday path. `ctx` reaches the classification
          // consumer's run (P4-FIX-12c).
          await drainRefreshQueue(tx, ctx)
          return await readSpecialPeriodRow(tx, id)
        },
        {
          scopeKind: input.scope_kind,
          scopeRef: input.scope_ref,
          rosterPatternId: input.roster_pattern_id,
          validFrom: input.valid_from,
          validTo: input.valid_to,
        },
      ),
    )
  }

  async update(
    id: string,
    input: CreateSpecialPeriodInput,
    ctx: WriteContext,
    before: SpecialPeriodRow,
  ): Promise<SpecialPeriodRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) =>
      withSpecialPeriodOverlapMapped(
        async () => {
          // Removing or narrowing a window changes the old scope too, so both its existing
          // and replacement contract/date pictures must be open before either is written.
          await assertSpecialPeriodWindowWritable(tx, {
            scope_kind: before.scope_kind,
            scope_ref: before.scope_ref,
            roster_pattern_id: before.roster_pattern_id,
            valid_from: before.valid_from,
            valid_to: before.valid_to,
          })
          await assertSpecialPeriodWindowWritable(tx, input)
          await tx.query(
            `UPDATE special_period_adjustment
                SET scope_kind = $2, scope_ref = $3, valid_from = $4::date, valid_to = $5::date,
                    roster_pattern_id = $6, adjust_kind = $7, adjust_value = $8::numeric,
                    billing_adjust_kind = $9, billing_adjust_value = $10::numeric,
                    name_ar = $11, reason = $12, unconfirmed = $13
              WHERE id = $1`,
            [
              id,
              input.scope_kind,
              input.scope_ref,
              input.valid_from,
              input.valid_to,
              input.roster_pattern_id,
              input.adjust_kind,
              input.adjust_value,
              input.billing_adjust_kind,
              input.billing_adjust_value,
              input.name_ar,
              input.reason,
              input.unconfirmed,
            ],
          )
          await drainRefreshQueue(tx, ctx)
          return await readSpecialPeriodRow(tx, id)
        },
        {
          scopeKind: input.scope_kind,
          scopeRef: input.scope_ref,
          rosterPatternId: input.roster_pattern_id,
          validFrom: input.valid_from,
          validTo: input.valid_to,
          excludeId: id,
        },
      ),
    )
  }
}

export class PgSpecialPeriodService implements SpecialPeriodService {
  private readonly repo = new SpecialPeriodRepository()

  async list(
    ctx: ScopeContext,
    query: ListSpecialPeriodsQuery,
  ): Promise<ListResult<SpecialPeriodRow>> {
    const base = {
      text: `SELECT ${SPECIAL_PERIOD_COLUMNS}
               FROM special_period_adjustment spa
               LEFT JOIN roster_pattern rp ON rp.id = spa.roster_pattern_id
              WHERE ($1::text IS NULL OR spa.id = $1)
                AND ($2::text IS NULL OR spa.scope_ref = $2)`,
      values: [query.id ?? null, query.scope_ref ?? null],
    }
    const scopedQuery = scoped(base, ctx, { legal_entity: 'spa.legal_entity_id' })
    return await pagedList<SpecialPeriodRow, SpecialPeriodListTotals>(appPool(), {
      select: 'special_periods.*',
      from: `(${scopedQuery.text}) AS special_periods`,
      values: scopedQuery.values,
      orderBy: ['valid_from DESC', 'id'],
      aggregates: {
        unconfirmed_count: 'COUNT(*) FILTER (WHERE unconfirmed)',
        override_count: 'COUNT(*) FILTER (WHERE billing_adjust_kind IS NOT NULL)',
      },
      mapRow: (raw) => raw as unknown as SpecialPeriodRow,
      mapTotals: (raw) => ({
        unconfirmed_count: Number(raw.unconfirmed_count ?? 0),
        override_count: Number(raw.override_count ?? 0),
      }),
      page: pageOf(query),
    })
  }

  async create(input: CreateSpecialPeriodInput, ctx: WriteContext): Promise<SpecialPeriodRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: CreateSpecialPeriodInput, ctx: WriteContext): Promise<SpecialPeriodRow> {
    const before = await readSpecialPeriodRow(appPool(), id)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }
}
