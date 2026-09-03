import { ulid } from 'ulid'
import type { CreateCycleInput, CycleRow, GenerateInput, GenerateSummary } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { generatePatternsFromCycle } from './generator/yearly-plan.js'
import { onlyRow, scopedByLegalEntity } from './generator-support.js'
import type { CycleService, ListResult } from './index.js'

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
  transition_day_rule, retired_at::text AS retired_at, created_by, created_at::text AS created_at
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

export class PgCycleService implements CycleService {
  private readonly repo = new CycleRepository()

  async list(ctx: ScopeContext, query: { site?: string; department?: string }): Promise<ListResult<CycleRow>> {
    const conditions = ['retired_at IS NULL']
    const values: unknown[] = []
    if (query.site !== undefined) {
      values.push(query.site)
      conditions.push(`scope_site_id = $${values.length}`)
    }
    if (query.department !== undefined) {
      values.push(query.department)
      conditions.push(`scope_department_id = $${values.length}`)
    }
    const base = {
      text: `SELECT ${CYCLE_COLUMNS}, count(*) OVER ()::int AS total_row_count
               FROM cycle_definition WHERE ${conditions.join(' AND ')}`,
      values,
    }
    const scopedQuery = scopedByLegalEntity(base, ctx)
    const { rows } = await appPool().query<CycleRow & { total_row_count: number }>(
      `${scopedQuery.text} ORDER BY code`,
      scopedQuery.values,
    )
    return {
      rows: rows.map(({ total_row_count: _total_row_count, ...row }) => row),
      total_row_count: rows[0]?.total_row_count ?? 0,
      totals: {},
    }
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
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: CreateCycleInput, ctx: WriteContext): Promise<CycleRow> {
    const before = await readCycleRow(id)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async generate(id: string, input: GenerateInput, ctx: WriteContext): Promise<GenerateSummary> {
    return inTransaction(async () => {
      // Confirms the cycle exists before spending a transaction expanding it — the same
      // "does not exist" → 404 the controller's `notFoundOn404` translates.
      await readCycleRow(id)

      const summary = await generatePatternsFromCycle({
        cycleId: id,
        from: input.from,
        to: input.to,
        periodKind: input.period_kind,
        crewOffsets: input.crew_offsets,
        patternCodes: input.pattern_codes,
      })

      if (!summary.unchanged) {
        await createAuditWriter().write({
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'roster_pattern',
          entityId: summary.patterns[0]?.roster_pattern_id ?? null,
          action: 'create',
          before: null,
          after: {
            cycle_id: summary.cycle_id,
            generator_version: summary.generator_version,
            patterns: summary.patterns.map((pattern) => ({
              roster_pattern_id: pattern.roster_pattern_id,
              code: pattern.code,
              crew_offset: pattern.crew_offset,
            })),
          },
          reason: ctx.reason ?? null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
      }

      return summary
    })
  }
}
