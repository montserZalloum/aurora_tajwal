import { ulid } from 'ulid'
import type {
  CreateCycleInput,
  CycleRow,
  GenerateInput,
  GenerateSummary,
  GeneratedCyclePattern,
  ListCyclesQuery,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { refreshCycleCache } from './generator/cycle-cache.js'
import { generatePatternsFromCycle } from './generator/yearly-plan.js'
import { drainRefreshQueue } from './projections/drain.js'
import { onlyRow, scopedByLegalEntity } from './generator-support.js'
import type { CycleService, ListResult } from './index.js'
import { assertDepartmentOfSite, scopeRefusal } from './scope-support.js'

/**
 * `cycle_definition` (FR-ROS-3a, phase-2 spec §1.1, migration 0200) and
 * `POST /cycles/{id}/generate` — the CRUD plus the one action route CONVENTIONS §4 asks a
 * bulk change to answer with its own preview: the `GenerateSummary` R-2's dialog reads.
 *
 * `generate()` is deliberately the ONLY write path here that does not go through
 * `Repository.writeAudited`: it can touch several `roster_pattern` rows in one call (one
 * per crew offset) and `writeAudited` is a single-row abstraction. The guarantee is the
 * same one anyway — the audit write joins the SAME ambient transaction
 * `generator/yearly-plan.ts`'s writes run in (`platform/db/tx.ts`'s `AsyncLocalStorage`),
 * so the patterns, their days and the audit event commit or roll back together — and it is
 * written ONLY when `!summary.unchanged`, which is what keeps a re-run that changed
 * nothing from adding a row that reports an edit that did not happen
 * (`generate-idempotent.spec.ts`).
 */

/**
 * PD-628 — R-2's «generated» state, read with every cycle row: the live SHARED snapshots
 * generated from it (not the `period_kind = 'cycle'` roster cache an assignment creates, not
 * a personal pattern) and when the generator last wrote one (migration 1090). Correlated
 * subqueries so the same text serves `INSERT … RETURNING`, `UPDATE … RETURNING` and the reads;
 * every read that uses it keeps its OWN top-level WHERE, so `scoped()`'s appended predicate
 * never lands inside one of these.
 */
const LIVE_SNAPSHOT = `g.generated_from_cycle_id = cycle_definition.id AND g.period_kind <> 'cycle'
                         AND g.retired_at IS NULL AND g.person_id IS NULL`
const GENERATED_STATE_COLUMNS = `
  (SELECT count(*)::int FROM roster_pattern g WHERE ${LIVE_SNAPSHOT}) AS generated_pattern_count,
  (SELECT to_char(max(g.last_generated_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
     FROM roster_pattern g WHERE ${LIVE_SNAPSHOT}) AS last_generated_at
`

/**
 * `name_en` is a real column as of migration 0203 (PD-93).
 *
 * It was not, for the length of this lane's work: `cycle_definition` had none, although
 * `shift_type` did and `CycleRow`/`CreateCycleInput` both declared one, and migration
 * 0202's own comment asserted that both tables carried it. The lane read back
 * `NULL::text AS name_en` and reported the mismatch instead of writing a migration outside
 * its brief — which was the right call and is why the defect was visible at all. What it
 * produced in the meantime was a field the schema accepted, validated and discarded.
 */
const CYCLE_COLUMNS = `
  id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar, name_en,
  cycle_length_days, boundary_day, anchor_date::text AS anchor_date, shift_sequence,
  transition_day_rule, retired_at::text AS retired_at, created_by, created_at::text AS created_at,
  ${GENERATED_STATE_COLUMNS}
`

class CycleRepository extends Repository<CycleRow> {
  protected readonly table = 'cycle_definition'

  async create(input: CreateCycleInput, ctx: WriteContext): Promise<CycleRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      const { rows } = await tx.query<CycleRow>(
        `INSERT INTO cycle_definition
           (id, scope_site_id, scope_department_id, code, name_ar, name_en,
            cycle_length_days, boundary_day, anchor_date, shift_sequence,
            transition_day_rule, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::jsonb, $11, $12)
         RETURNING ${CYCLE_COLUMNS}`,
        [
          id,
          input.scope_site_id,
          input.scope_department_id,
          input.code,
          input.name_ar,
          input.name_en,
          input.cycle_length_days,
          input.boundary_day,
          input.anchor_date,
          JSON.stringify(input.shift_sequence),
          input.transition_day_rule,
          ctx.actorId,
        ],
      )
      return onlyRow(rows, 'cycle_definition', id)
    })
  }

  async update(id: string, input: CreateCycleInput, ctx: WriteContext, before: CycleRow): Promise<CycleRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<CycleRow>(
        `UPDATE cycle_definition
            SET scope_site_id = $2, scope_department_id = $3, code = $4, name_ar = $5,
                name_en = $6, cycle_length_days = $7, boundary_day = $8, anchor_date = $9::date,
                shift_sequence = $10::jsonb, transition_day_rule = $11
          WHERE id = $1
          RETURNING ${CYCLE_COLUMNS}`,
        [
          id,
          input.scope_site_id,
          input.scope_department_id,
          input.code,
          input.name_ar,
          input.name_en,
          input.cycle_length_days,
          input.boundary_day,
          input.anchor_date,
          JSON.stringify(input.shift_sequence),
          input.transition_day_rule,
        ],
      )
      return onlyRow(rows, 'cycle_definition', id)
    })
  }
}

/** Unscoped — a row a caller already named, the same convention `kernel/org`'s services use. */
async function readCycleRow(id: string): Promise<CycleRow> {
  const { rows } = await appPool().query<CycleRow>(`SELECT ${CYCLE_COLUMNS} FROM cycle_definition WHERE id = $1`, [id])
  return onlyRow(rows, 'cycle_definition', id)
}

/**
 * Q-28. Every pattern generated from a cycle carries the cycle's scope at the time
 * (`generator/yearly-plan.ts`), and that scope is part of the pattern's BR-14 identity. Moving
 * the cycle to another site or department afterwards would leave those patterns behind in the
 * old scope and have the next generation file a second, parallel set under the new one — so
 * once anything live was generated, the scope is fixed. A new scope is a new cycle.
 */
async function assertScopeUnchangedOnceGenerated(before: CycleRow, input: CreateCycleInput): Promise<void> {
  if (before.scope_site_id === input.scope_site_id && before.scope_department_id === input.scope_department_id) return
  const { rows } = await appPool().query(
    'SELECT 1 FROM roster_pattern WHERE generated_from_cycle_id = $1 AND retired_at IS NULL LIMIT 1',
    [before.id],
  )
  if (rows.length > 0) {
    throw scopeRefusal(
      'cycle_scope_locked',
      `cycle ${before.id} already generated patterns in its scope; create a new cycle for another scope`,
      'لا يمكن تغيير نطاق دورة وُلِّدت منها أنماط — أنشئ دورة جديدة للنطاق الآخر',
    )
  }
}

export class PgCycleService implements CycleService {
  private readonly repo = new CycleRepository()

  async list(ctx: ScopeContext, query: ListCyclesQuery): Promise<ListResult<CycleRow>> {
    const conditions = ['retired_at IS NULL']
    const values: unknown[] = []
    if (query.site !== undefined) {
      values.push(query.site)
      conditions.push(`scope_site_id = $${values.length}`)
    }
    if (query.department !== undefined) {
      // PD-503: the cycles this department may use — its own and its site's site-wide ones.
      values.push(query.department)
      const ref = `$${values.length}`
      conditions.push(
        `(scope_department_id = ${ref} OR (scope_department_id IS NULL ` +
          `AND scope_site_id = (SELECT d.site_id FROM department d WHERE d.id = ${ref})))`,
      )
    }
    const base = {
      text: `SELECT ${CYCLE_COLUMNS}
               FROM cycle_definition WHERE ${conditions.join(' AND ')}`,
      values,
    }
    const scopedQuery = scopedByLegalEntity(base, ctx)
    return await pagedList<CycleRow>(appPool(), {
      select: 'cycles.*',
      from: `(${scopedQuery.text}) AS cycles`,
      values: scopedQuery.values,
      orderBy: ['code ASC', 'id'],
      mapRow: (raw) => raw as unknown as CycleRow,
      page: pageOf(query),
    })
  }

  async get(id: string, ctx: ScopeContext): Promise<CycleRow> {
    const query = scopedByLegalEntity(
      { text: `SELECT ${CYCLE_COLUMNS} FROM cycle_definition WHERE id = $1`, values: [id] },
      ctx,
    )
    const { rows } = await appPool().query<CycleRow>(query.text, query.values)
    return onlyRow(rows, 'cycle_definition', id)
  }

  async create(input: CreateCycleInput, ctx: WriteContext): Promise<CycleRow> {
    await assertDepartmentOfSite(input.scope_site_id, input.scope_department_id)
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: CreateCycleInput, ctx: WriteContext): Promise<CycleRow> {
    const before = await readCycleRow(id)
    await assertDepartmentOfSite(input.scope_site_id, input.scope_department_id)
    await assertScopeUnchangedOnceGenerated(before, input)
    return inTransaction(async (tx) => {
      const row = await this.repo.update(id, input, ctx, before)
      // 0735 + PD-628: the cycle is the source of truth for everything generated from it —
      // the continuous roster cache AND every live snapshot R-3 shows are re-derived from the
      // edited definition, locked (closed / proposed) months excepted. Each pattern that moved
      // is audited, and the projections of every contract that moved are drained on this
      // same transaction.
      const synced = await refreshCycleCache(tx, id)
      if (synced.length > 0) {
        await createAuditWriter().writeMany(
          synced.map((pattern) => ({
            ...auditBase(ctx, before.legal_entity_id),
            entityId: pattern.roster_pattern_id,
            action: 'update' as const,
            before: null,
            after: { cycle_id: id, mode: 'sync', trigger: 'cycle_edit', ...pattern },
          })),
        )
        await drainRefreshQueue(tx, ctx)
      }
      return row
    })
  }

  async generate(id: string, input: GenerateInput, ctx: WriteContext): Promise<GenerateSummary> {
    return inTransaction(async () => {
      // Confirms the cycle exists before spending a transaction expanding it — the same
      // "does not exist" → 404 the controller's `notFoundOn404` translates.
      const cycle = await readCycleRow(id)

      const { records, ...summary } = await generatePatternsFromCycle({
        cycleId: id,
        from: input.from,
        to: input.to,
        periodKind: input.period_kind,
        crewOffsets: input.crew_offsets,
        patternCodes: input.pattern_codes,
      })

      // PD-628: one event per pattern this call created or changed — who, which cycle, which
      // pattern, the requested range and type, create vs regenerate. A re-run that changed
      // nothing writes nothing (`generate-idempotent.spec.ts`).
      const changed = records.filter((record) => record.changed)
      if (changed.length > 0) {
        await createAuditWriter().writeMany(
          changed.map((record) => ({
            ...auditBase(ctx, cycle.legal_entity_id),
            entityId: record.roster_pattern_id,
            action: record.mode === 'create' ? ('create' as const) : ('update' as const),
            before: record.before,
            after: {
              cycle_id: id,
              code: record.code,
              crew_offset: record.crew_offset,
              period_kind: input.period_kind,
              from: input.from,
              to: input.to,
              mode: record.mode,
              days_written: record.days_written,
              locked_days_kept: record.locked_days_kept,
              retired_pattern_id: record.retired_pattern_id,
              generator_version: summary.generator_version,
            },
          })),
        )
      }

      return summary
    })
  }

  async generatedPatterns(id: string, ctx: ScopeContext): Promise<GeneratedCyclePattern[]> {
    await this.get(id, ctx)
    const { rows } = await appPool().query<GeneratedCyclePattern>(
      `SELECT id AS roster_pattern_id, code, crew_offset, period_kind,
              period_start::text AS period_start, period_end::text AS period_end,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
              to_char(last_generated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_generated_at
         FROM roster_pattern
        WHERE generated_from_cycle_id = $1 AND period_kind <> 'cycle'
          AND retired_at IS NULL AND person_id IS NULL
        ORDER BY period_start, code, crew_offset, id`,
      [id],
    )
    return rows
  }
}

function auditBase(ctx: WriteContext, legalEntityId: string) {
  return {
    actorId: ctx.actorId,
    legalEntityId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'roster_pattern',
    reason: ctx.reason ?? null,
    reasonCodeId: null,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  }
}
