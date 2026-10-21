import { ulid } from 'ulid'
import type {
  AssignmentListTotals,
  AssignmentRow,
  CloseAssignmentInput,
  PutAssignmentInput,
  PutAssignmentResult,
  ListAssignmentsQuery,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import type { AssignmentService, ListResult } from './index.js'
import { assignmentOverlapError, withAssignmentWrite, type ConflictingSegment } from './assignment-support.js'
import {
  assertAssignmentChangeAllowed,
  assertContractEffectiveOn,
  assertLockedRosterUnchanged,
  closeChangedRange,
  putChangedRange,
  reopenTouchedDays,
  snapshotLockedRoster,
} from './assignment-governance.js'
import { drainRefreshQueue } from './projections/drain.js'
import { assignablePatternId, ensureCycleCoverage } from './generator/cycle-cache.js'

/**
 * `pattern_assignment` — dated assignment segments (FR-ROS-3c, PRD-INV-3, spec §1.3/§2.2,
 * migration 0200). P2-T06.
 *
 * Three properties of this file are the case bank rather than style:
 *
 *   **The overlap refusal is the database's.** No `SELECT` ever precedes a write to decide
 *   whether it is allowed — `pattern_assignment_no_overlap`'s `EXCLUDE` decides that, and a
 *   `23P01` is translated by `withAssignmentWrite` (`assignment-support.ts`) into
 *   `409 AssignmentOverlap` naming the segment that is standing there. Pre-checking would
 *   race the write it stood in for (`invariants/inv-03.spec.ts` attempts the violation
 *   directly against the database, not through this service).
 *
 *   **The split is one transaction, two audited writes.** `PUT /assignments` with a
 *   `valid_from` inside a standing segment shrinks that segment's `valid_to` to the split
 *   date and opens a new one — both through `Repository.writeAudited`, both inside the
 *   same ambient transaction (`platform/db/tx.ts`), so a failure on either leaves neither
 *   (`gates/p2/assignment-split-and-open-ended.spec.ts`, "the split is ONE transaction").
 *
 *   **The department and personal-pattern rules are the trigger's, not this file's.**
 *   Migration 0200's `pattern_assignment_contract_guard` already holds a segment's
 *   `department_id` equal to its contract's and refuses a personal pattern (case B4) to
 *   anybody but the person it names; this file only translates whichever fires.
 */

const ASSIGNMENT_COLUMNS = `
  a.id, a.legal_entity_id, a.person_id, a.employment_contract_id, a.department_id,
  a.roster_pattern_id, p.code AS pattern_code, p.name_ar AS pattern_name_ar,
  a.valid_from::text AS valid_from, a.valid_to::text AS valid_to,
  a.reason, a.flip_event_id, a.created_by, a.created_at::text AS created_at
`
const ASSIGNMENT_FROM = 'FROM pattern_assignment a JOIN roster_pattern p ON p.id = a.roster_pattern_id'

/**
 * ONLY `legal_entity` — `contract.repository.ts`'s own reasoning: naming `department`
 * here would make every context that grants no department scope, which is every staff
 * context the phase-1/2 specs build (`app.asStaff()`'s own), answer with no rows at all.
 */
const SCOPE_COLUMNS = { legal_entity: 'a.legal_entity_id' } as const

/**
 * One option per code, sorted. Monthly slices share a code, and a later slice may carry a
 * renamed `name_ar` — the first name seen for a code is kept.
 */
function patternOptionsOf(raw: unknown): AssignmentListTotals['pattern_options'] {
  const byCode = new Map<string, string | null>()
  for (const item of (raw ?? []) as Array<{ code: string; name_ar: string | null }>) {
    if (!byCode.has(item.code)) byCode.set(item.code, item.name_ar ?? null)
  }
  return [...byCode.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([code, name_ar]) => ({ code, name_ar }))
}

class AssignmentRepository extends Repository<AssignmentRow> {
  protected readonly table = 'pattern_assignment'

  private async lookupContractPerson(employmentContractId: string): Promise<string> {
    const { rows } = await this.tx().query<{ person_id: string }>(
      'SELECT person_id FROM employment_contract WHERE id = $1',
      [employmentContractId],
    )
    const row = rows[0]
    if (!row) throw new Error(`employment contract ${employmentContractId} does not exist`)
    return row.person_id
  }

  private async readRow(id: string): Promise<AssignmentRow | undefined> {
    const { rows } = await this.tx().query<AssignmentRow>(
      `SELECT ${ASSIGNMENT_COLUMNS} ${ASSIGNMENT_FROM} WHERE a.id = $1`,
      [id],
    )
    return rows[0]
  }

  /**
   * The segment covering `onDate` for this contract, if any — what a `PUT` splits.
   * Selected in the SAME shape as `AssignmentOverlapDetails.conflicting_segment` (not
   * just its id) so `put()`'s same-day guard below can raise that envelope directly,
   * with no second query, when the covering segment turns out not to be splittable.
   */
  private async findCoveringSegment(
    employmentContractId: string,
    onDate: string,
  ): Promise<ConflictingSegment | undefined> {
    const { rows } = await this.tx().query<ConflictingSegment>(
      `SELECT a.id, a.roster_pattern_id, p.code AS pattern_code, p.name_ar AS pattern_name_ar,
              per.name_ar AS person_name_ar, d.name_ar AS department_name_ar,
              a.valid_from::text AS valid_from,
              to_char(a.valid_from, 'DD/MM/YYYY') AS valid_from_label,
              a.valid_to::text AS valid_to
         FROM pattern_assignment a
         JOIN roster_pattern p ON p.id = a.roster_pattern_id
         JOIN employment_contract ec ON ec.id = a.employment_contract_id
         JOIN person per ON per.id = ec.person_id
         LEFT JOIN department d ON d.id = a.department_id
        WHERE a.employment_contract_id = $1
          AND a.valid_from <= $2::date
          AND (a.valid_to IS NULL OR $2::date < a.valid_to)
        LIMIT 1`,
      [employmentContractId, onDate],
    )
    return rows[0]
  }

  /** Shortens the standing segment to the split date, exclusive. Never deletes (INV-10). */
  private async shrink(id: string, splitAt: string, ctx: WriteContext): Promise<AssignmentRow> {
    const before = await this.readRow(id)
    if (!before) throw new Error(`pattern_assignment ${id} does not exist`)
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<AssignmentRow>(
        `UPDATE pattern_assignment a SET valid_to = $2::date
           FROM roster_pattern p
          WHERE a.id = $1 AND p.id = a.roster_pattern_id
          RETURNING ${ASSIGNMENT_COLUMNS}`,
        [id, splitAt],
      )
      const row = rows[0]
      if (!row) throw new Error(`pattern_assignment ${id} does not exist`)
      return row
    })
  }

  /** Opens a new segment. Trips the EXCLUDE and the contract guard exactly as a hand-written INSERT would. */
  private async insertSegment(
    input: PutAssignmentInput,
    personId: string,
    ctx: WriteContext,
  ): Promise<AssignmentRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      // 0735: an assignment to a generated pattern is stored against its cycle's continuous
      // pattern, so the chosen snapshot's own `[from, to]` never bounds the roster.
      const rosterPatternId = await assignablePatternId(tx, input.roster_pattern_id)
      const { rows } = await tx.query<AssignmentRow>(
        `WITH ins AS (
           INSERT INTO pattern_assignment
             (id, person_id, employment_contract_id, department_id, roster_pattern_id,
              valid_from, valid_to, reason, created_by)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9)
           RETURNING *
         )
         SELECT ins.id, ins.legal_entity_id, ins.person_id, ins.employment_contract_id,
                ins.department_id, ins.roster_pattern_id, p.code AS pattern_code,
                p.name_ar AS pattern_name_ar,
                ins.valid_from::text AS valid_from, ins.valid_to::text AS valid_to,
                ins.reason, ins.flip_event_id, ins.created_by, ins.created_at::text AS created_at
           FROM ins JOIN roster_pattern p ON p.id = ins.roster_pattern_id`,
        [
          id,
          personId,
          input.employment_contract_id,
          input.department_id,
          rosterPatternId,
          input.valid_from,
          input.valid_to,
          input.reason,
          ctx.actorId,
        ],
      )
      const row = rows[0]
      if (!row) throw new Error('pattern_assignment insert returned no row')
      return row
    })
  }

  async put(input: PutAssignmentInput, ctx: WriteContext): Promise<PutAssignmentResult> {
    const personId = await this.lookupContractPerson(input.employment_contract_id)
    // A date STRICTLY inside a standing segment splits it; adjacent or unclaimed dates
    // open a new one. This read decides which SQL runs; it decides nothing about whether
    // the write is ALLOWED — the EXCLUDE constraint still has the final word either way.
    const covering = await this.findCoveringSegment(input.employment_contract_id, input.valid_from)

    // NOT IN ANY SPEC OR TEST — found in review, not by a failing test, and recorded by
    // the orchestrator as an open question for the project owner rather than a settled
    // rule. A `valid_from` EQUAL to the covering segment's own start is not a split: the
    // "shrink" step would set that segment's `valid_to` to its own `valid_from`, which
    // trips migration 0200's `pattern_assignment_valid_range` CHECK (`valid_to IS NULL OR
    // valid_from < valid_to`, SQLSTATE 23514) — a code `withAssignmentWrite` does not
    // translate, because 23514 could come from elsewhere later and must not be relabelled
    // as an overlap in general. The requested segment DOES overlap the standing one
    // exactly (same contract, same first day), and the standing one cannot be shortened
    // to nothing, so this is refused the same way any other overlap is: 409
    // AssignmentOverlap, naming the standing segment. Two other shapes were weighed and
    // set aside: replacing the standing segment in place (silently discards its own
    // `valid_to`, `reason` and audit trail) and a bare 422 (this IS an overlap, not a
    // malformed request).
    if (covering && covering.valid_from === input.valid_from) {
      throw assignmentOverlapError(
        input.employment_contract_id,
        { from: input.valid_from, to: input.valid_to },
        covering,
      )
    }

    return withAssignmentWrite(
      async () => {
        const segments: AssignmentRow[] = []
        if (covering) segments.push(await this.shrink(covering.id, input.valid_from, ctx))
        segments.push(await this.insertSegment(input, personId, ctx))
        return { segments, outcome: covering ? 'split' : 'opened' } as const
      },
      {
        employmentContractId: input.employment_contract_id,
        from: input.valid_from,
        to: input.valid_to,
        excludeId: covering?.id,
      },
    )
  }

  async close(id: string, input: CloseAssignmentInput, ctx: WriteContext): Promise<AssignmentRow> {
    const before = await this.readRow(id)
    if (!before) throw new Error(`pattern_assignment ${id} does not exist`)

    return withAssignmentWrite(
      () =>
        this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
          const { rows } = await tx.query<AssignmentRow>(
            `UPDATE pattern_assignment a SET valid_to = $2::date
               FROM roster_pattern p
              WHERE a.id = $1 AND p.id = a.roster_pattern_id
              RETURNING ${ASSIGNMENT_COLUMNS}`,
            [id, input.valid_to],
          )
          const row = rows[0]
          if (!row) throw new Error(`pattern_assignment ${id} does not exist`)
          return row
        }),
      {
        employmentContractId: before.employment_contract_id,
        from: before.valid_from,
        to: input.valid_to,
        excludeId: id,
      },
    )
  }
}

export class PgAssignmentService implements AssignmentService {
  private readonly repo = new AssignmentRepository()

  async list(
    ctx: ScopeContext,
    query: ListAssignmentsQuery,
  ): Promise<ListResult<AssignmentRow>> {
    const clauses: string[] = []
    const values: unknown[] = []

    if (query['contract']) {
      values.push(query['contract'])
      clauses.push(`a.employment_contract_id = $${values.length}`)
    }
    if (query['person']) {
      values.push(query['person'])
      clauses.push(`a.person_id = $${values.length}`)
    }
    if (query['department']) {
      values.push(query['department'])
      clauses.push(`a.department_id = $${values.length}`)
    }
    if (query['period']) {
      values.push(`${query['period']}-01`)
      const i = values.length
      clauses.push(
        `daterange(a.valid_from, a.valid_to, '[)') && daterange($${i}::date, ($${i}::date + INTERVAL '1 month')::date, '[)')`,
      )
    }
    if (query['q']) {
      values.push(query['q'])
      const i = values.length
      clauses.push(
        `(per.master_job_number LIKE $${i} || '%' OR ` +
          `per.name_ar ILIKE '%' || $${i} || '%' OR per.name_en ILIKE '%' || $${i} || '%')`,
      )
    }

    const base = {
      text: `SELECT ${ASSIGNMENT_COLUMNS},
                    per.name_ar AS person_name_ar, per.master_job_number,
                    ec.site_id, s.name_ar AS site_name_ar
               ${ASSIGNMENT_FROM}
               JOIN person per ON per.id = a.person_id
               JOIN employment_contract ec ON ec.id = a.employment_contract_id
               LEFT JOIN site s ON s.id = ec.site_id${
        clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : ''
      }`,
      values,
    }
    // The pattern filter is applied OUTSIDE the scoped set so `pattern_options` can read the
    // same set without it: the filter's options are every code on file, not the one chosen.
    const scopedQuery = scoped(base, ctx, SCOPE_COLUMNS)
    const listValues = [...scopedQuery.values]
    let where: string | undefined
    if (query['pattern_code']) {
      listValues.push(query['pattern_code'])
      where = `pattern_code = $${listValues.length}`
    }
    return await pagedList<AssignmentRow, AssignmentListTotals>(appPool(), {
      select: 'assignments.*',
      from: `(${scopedQuery.text}) AS assignments`,
      values: listValues,
      where,
      orderBy: ['valid_from ASC', 'id'],
      aggregates: {
        distinct_person_count: 'COUNT(DISTINCT person_id)',
        pattern_options: `(SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('code', o.pattern_code, 'name_ar', o.pattern_name_ar)), '[]'::jsonb) FROM (${scopedQuery.text}) AS o)`,
      },
      mapRow: (raw) => raw as unknown as AssignmentRow,
      mapTotals: (raw) => ({
        distinct_person_count: Number(raw.distinct_person_count ?? 0),
        pattern_options: patternOptionsOf(raw.pattern_options),
      }),
      page: pageOf(query),
    })
  }

  async put(input: PutAssignmentInput, ctx: WriteContext): Promise<PutAssignmentResult> {
    return inTransaction(async (tx) => {
      // 0745 governance (`assignment-governance.ts`): not under a coverage exception, and a
      // locked month's effective roster may not move.
      await assertContractEffectiveOn(tx, input.employment_contract_id, input.valid_from)
      const changed = await putChangedRange(tx, input)
      await assertAssignmentChangeAllowed(tx, changed)
      const locked = await snapshotLockedRoster(tx, changed)
      const result = await this.repo.put(input, ctx)
      // 0735: every date of the new segment resolves — the cycle cache is filled over its
      // whole window (open end → the rolling horizon) before the projections are drained.
      await ensureCycleCoverage(tx, { contractIds: [input.employment_contract_id] })
      await assertLockedRosterUnchanged(tx, changed, locked)
      // spec §2.4: a shrink-and-open (split) or a plain open both dirty
      // `pattern_assignment`, which 0201's trigger enqueues for the touched contract's
      // months — drain on the SAME tx the write just used, before the request returns.
      // `ctx` travels through so the classification consumer's run carries the writing
      // actor (P4-FIX-12c).
      await drainRefreshQueue(tx, ctx)
      await reopenTouchedDays(tx, changed, ctx)
      return result
    })
  }

  async close(id: string, input: CloseAssignmentInput, ctx: WriteContext): Promise<AssignmentRow> {
    return inTransaction(async (tx) => {
      const changed = await closeChangedRange(tx, id, input.valid_to)
      if (changed) await assertAssignmentChangeAllowed(tx, changed)
      const locked = changed ? await snapshotLockedRoster(tx, changed) : null
      const result = await this.repo.close(id, input, ctx)
      if (changed && locked) await assertLockedRosterUnchanged(tx, changed, locked)
      // Closing shortens a segment, which the `_old` trigger variant enqueues for the
      // months the segment USED to cover — the same reason the create path enqueues for
      // the months it now covers. `ctx` reaches the classification consumer (P4-FIX-12c).
      await drainRefreshQueue(tx, ctx)
      if (changed) await reopenTouchedDays(tx, changed, ctx)
      return result
    })
  }
}
