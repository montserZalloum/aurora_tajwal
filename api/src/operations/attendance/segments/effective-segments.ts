import type { AttendanceSegment, PairingMethod, SourceFlag } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { toBusinessDate } from '../../../platform/time.js'
import { scopedByLegalEntity } from '../grid/grid-support.js'
import { segmentOrigin } from './origin.js'

/**
 * EFFECTIVE SEGMENTS (PD-673 R3, R7, study §10 and §15).
 *
 * ONE PREDICATE, WRITTEN ONCE, so the readers that adopt it cannot disagree about which
 * segments count. The definition, verbatim from R3: «attributed, `superseded_by_pair_id
 * IS NULL`, `held_by_item_id IS NULL`».
 *
 *   · ATTRIBUTED (`employment_contract_id = $contract`): pairing has no contract yet
 *     (`queue.service.ts:585` reads exactly these rows as unattributed evidence), and 627
 *     pairs in the dev corpus are unattributed. An unattributed pair is evidence, not
 *     attendance, and it belongs to no grid cell.
 *   · NOT SUPERSEDED: a correction of what happened supersedes a segment (R2). The
 *     superseded row and its events stay readable AS EVIDENCE — forever, not for a week —
 *     and T-4 returns them only when the caller asks with `include_superseded=true`.
 *   · NOT HELD: `held_by_item_id IS NULL` is the WS-B half. It is written here as a
 *     commented-out predicate with its landing site named, rather than omitted, because the
 *     temptation to add it later is exactly the kind of edit that has to be made in ELEVEN
 *     other readers (§15.5 counts them) instead of ONE.
 *
 * The same `entry_date` predicate as every existing reader (`grid.service.ts:418`,
 * `person-month.service.ts:266`, `payable.service.ts:115`): the day a segment belongs to
 * is the shift-grouping rule's answer (R1 / §16), and until WS-C moves that rule the
 * column is what it already is.
 */

/** The ONE effective-segment predicate. `alias` is the `punch_pair` alias, `contractParam` the
 *  1-based parameter number carrying the contract id. */
export function effectiveSegmentPredicate(
  alias = 'p',
  contractParam = 1,
): string {
  return [
    `${alias}.employment_contract_id = $${contractParam}`,
    `${alias}.superseded_by_pair_id IS NULL`,
    // WS-B adds: `${alias}.held_by_item_id IS NULL`,
  ].join(' AND ')
}

/**
 * The same predicate, for a read that is already scoped to ONE contract and therefore needs
 * no contract column in it — the parameter numbering is the caller's business, which is
 * why `contractParam` exists rather than a second copy of the text.
 *
 * `out_at IS NOT NULL` IS NOT A WORKAROUND, IT IS R1's DEFINITION. PD-673 R1 defines the
 * unit as a COMPLETE IN→OUT pair: an open pair is an IN with no OUT, which is evidence
 * waiting for a supervisor (and is exactly what `has_open_evidence` reports on the cell) and
 * is not a segment. It is also why this clause is load-bearing today rather than defensive:
 * `punch_pair.out_at` is nullable until WS-B's NOT NULL, and `groupSegments` composes
 * instants, so an open pair reaching it would throw on `null.toISOString()` and take the
 * whole grid down over one incomplete day. WS-B does not delete this line — it makes it
 * always true.
 */
export function effectiveSegmentPredicateForDay(alias = 'p'): string {
  return [`${alias}.superseded_by_pair_id IS NULL`, `${alias}.out_at IS NOT NULL`].join(' AND ')
}

/** One row as the table holds it, before the origin is derived. */
type SegmentDbRow = {
  id: string
  employment_contract_id: string
  person_id: string
  entry_date: string
  in_at: Date
  out_at: Date
  pairing_method: PairingMethod
  source_flag: SourceFlag | null
}

/**
 * `crosses_midnight` IS DERIVED FROM THE INSTANTS, NEVER RE-DECIDED FROM THE CLOCKS.
 *
 * A 24 h segment is `in_at === out_at` (R1: «the only spelling of a 24 h segment is equal
 * clocks plus `ends_next_day = true`»), so the naive reading «crosses midnight ⟺ in > out»
 * reports 24 h shifts as NOT crossing and renders them as zero hours. The honest test is
 * the one every date-bearing field in this system already uses — `toBusinessDate` (the
 * Amman civil date) against the segment's own `entry_date` — which is what
 * `grid.service.ts:587` computes for the legacy `crosses_midnight` cell field, so the new
 * per-segment flag and the old per-cell flag cannot disagree about the same night shift.
 */
function crossesMidnightOf(outAt: Date, entryDate: string): boolean {
  return toBusinessDate(outAt) !== entryDate
}

/** Rows of one contract-day, in the order a reader should render them. */
export type ContractDaySegment = AttendanceSegment

/** `${contractId}|${date}` — the grouping key both the grid and T-4 build cells on. */
export function segmentKey(employmentContractId: string, date: string): string {
  return `${employmentContractId}|${date}`
}

/**
 * ONE statement for a whole grid, a whole person's month, or a whole approval sheet.
 *
 * THE SHAPE IS `(contract, date)` × ONE QUERY, and that is the whole point of the function
 * existing. The grid is 14,136 cells (`grid.ts:82`); a reader that asked per cell would
 * issue 14,136 statements and turn a 456 ms screen into a timeout, and a reviewer would
 * have to check 14,136 call sites for N+1 instead of one. `rostering_shift_windows` and
 * `rosterDays` are batched for the same reason and say so at their own call sites
 * (`roster-day.ts:176-181`: «N per-contract calls is the wrong shape»).
 *
 * The result is grouped IN MEMORY by `segmentKey` rather than returned as JSON per row:
 * a JSON aggregate would make the origin derivation impossible in SQL (it is TypeScript,
 * in `./origin.js`) and would hide the one row-per-segment shape a reader needs to count
 * and order them.
 */
export async function loadEffectiveSegments(
  ctx: ScopeContext,
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, AttendanceSegment[]>> {
  const grouped = new Map<string, AttendanceSegment[]>()
  if (contractIds.length === 0) return grouped

  // Scoped INNER, ordered OUTER — `grid.service.ts:156-160` says why in full: `scoped()`
  // appends its predicate at the very END of the text, so a trailing `ORDER BY` of its own
  // turns the appended `AND legal_entity_id IN (…)` into one more ORDER BY list item and
  // Postgres rejects it with «argument of AND must be type boolean, not type text». The
  // ordering is the READER's requirement, not the filter's, so it belongs outside the scope.
  const inner = scopedByLegalEntity(
    {
      text: `
        SELECT p.id, p.employment_contract_id, p.person_id,
               to_char(p.entry_date, 'YYYY-MM-DD') AS entry_date,
               p.in_at, p.out_at, p.pairing_method,
               ar.source_flag
          FROM punch_pair p
          LEFT JOIN attendance_record ar
                 ON ar.employment_contract_id = p.employment_contract_id
                AND ar.entry_date = p.entry_date
          WHERE p.employment_contract_id = ANY($1::text[])
            AND p.entry_date BETWEEN $2::date AND $3::date
            AND ${effectiveSegmentPredicateForDay('p')}
      `,
      values: [contractIds, from, to],
    },
    ctx,
    'p.legal_entity_id',
  )
  const query = {
    text: `SELECT * FROM (${inner.text}) effective ORDER BY employment_contract_id, entry_date, in_at, id`,
    values: inner.values,
  }
  const { rows } = await appPool().query<SegmentDbRow>(query.text, query.values)
  return groupSegments(rows)
}

function groupSegments(rows: readonly SegmentDbRow[]): Map<string, AttendanceSegment[]> {
  const grouped = new Map<string, AttendanceSegment[]>()
  for (const row of rows) {
    const segment: AttendanceSegment = {
      pair_id: row.id,
      in_at: row.in_at.toISOString(),
      out_at: row.out_at.toISOString(),
      origin: segmentOrigin(row.pairing_method, row.source_flag),
      crosses_midnight: crossesMidnightOf(row.out_at, row.entry_date),
    }
    const key = segmentKey(row.employment_contract_id, row.entry_date)
    const bucket = grouped.get(key)
    if (bucket) bucket.push(segment)
    else grouped.set(key, [segment])
  }
  return grouped
}

/**
 * THE SAME READ, TENANT-PINNED BY A LEGAL ENTITY instead of a `ScopeContext`.
 *
 * The approval chain runs on a `StationScope` (`approval.service.ts:235`) and has already
 * pinned the tenant twice over — every query it makes is keyed `ds.id = ANY($1)` inside a
 * `daily_sheet` row that carries its own `legal_entity_id`, and the row set it is enriching
 * came out of that scoped join. Threading a `ScopeContext` into the workflow surface purely
 * to re-derive a filter it has already applied would be the sort of coupling the kernel
 * surface exists to prevent, so this variant takes the id the caller already holds.
 *
 * The PREDICATE is the same `effectiveSegmentPredicateForDay` and the grouping is the same
 * `groupSegments` as the scoped read above — one definition of «effective», two ways of
 * naming the tenant.
 */
export async function loadEffectiveSegmentsForLegalEntity(
  legalEntityId: string,
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, AttendanceSegment[]>> {
  const grouped = new Map<string, AttendanceSegment[]>()
  if (contractIds.length === 0) return grouped

  const { rows } = await appPool().query<SegmentDbRow>(
    `SELECT p.id, p.employment_contract_id, p.person_id,
            to_char(p.entry_date, 'YYYY-MM-DD') AS entry_date,
            p.in_at, p.out_at, p.pairing_method,
            ar.source_flag
       FROM punch_pair p
       LEFT JOIN attendance_record ar
              ON ar.employment_contract_id = p.employment_contract_id
             AND ar.entry_date = p.entry_date
      WHERE p.employment_contract_id = ANY($1::text[])
        AND p.entry_date BETWEEN $2::date AND $3::date
        AND p.legal_entity_id = $4
        AND ${effectiveSegmentPredicateForDay('p')}
   ORDER BY p.employment_contract_id, p.entry_date, p.in_at, p.id`,
    [contractIds, from, to, legalEntityId],
  )
  return groupSegments(rows)
}

/**
 * The SUPERSEDED segments for the same population, and nothing else.
 *
 * R2 IS WHY THEY EXIST AT ALL: «no path deletes a `punch_event`, a `punch_pair` or a raw
 * import row… a correction of what happened supersedes a segment; the superseded segment
 * and its events stay readable as evidence». This is the only read that returns them, and
 * T-4 only calls it when the caller sent `include_superseded=true` — a month of 31 × N
 * cells is mostly empty of them, and shipping them by default would triple T-4's payload
 * to carry nothing.
 */
export async function loadSupersededSegments(
  ctx: ScopeContext,
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, AttendanceSegment[]>> {
  const grouped = new Map<string, AttendanceSegment[]>()
  if (contractIds.length === 0) return grouped

  const inner = scopedByLegalEntity(
    {
      text: `
        SELECT p.id, p.employment_contract_id, p.person_id,
               to_char(p.entry_date, 'YYYY-MM-DD') AS entry_date,
               p.in_at, p.out_at, p.pairing_method,
               ar.source_flag
          FROM punch_pair p
          LEFT JOIN attendance_record ar
                 ON ar.employment_contract_id = p.employment_contract_id
                AND ar.entry_date = p.entry_date
         WHERE p.employment_contract_id = ANY($1::text[])
           AND p.entry_date BETWEEN $2::date AND $3::date
           AND p.superseded_by_pair_id IS NOT NULL
      `,
      values: [contractIds, from, to],
    },
    ctx,
    'p.legal_entity_id',
  )
  const query = {
    text: `SELECT * FROM (${inner.text}) superseded ORDER BY employment_contract_id, entry_date, in_at, id`,
    values: inner.values,
  }
  const { rows } = await appPool().query<SegmentDbRow>(query.text, query.values)
  return groupSegments(rows)
}

/** The kinds whose open item means a person-day has evidence that is not yet a segment. */
export const OPEN_EVIDENCE_KINDS = ['unpaired_punch', 'orphan_out'] as const

/**
 * `has_open_evidence`, ONE statement per grid / person-month / sheet.
 *
 * THE PREDICATE IS A COPY OF `day-facts.ts:224-237`'s FIRST BRANCH, and deliberately so.
 * Those two queue kinds carry `subject_ref = { punch_event_id }` and NOTHING ELSE
 * (`packages/contracts/src/attendance/queue.ts:95-98`, written by `pairing.service.ts:384`
 * and `:400`) — no contract, no `entry_date` — so the only way to place an item on a day is
 * to join the punch it names. The join is the same one `loadHoldingItems` already makes, and
 * it rides the same index (`punch_event_person_day ON punch_event (person_id,
 * entry_date_provisional)`, 0300:195-196).
 *
 * IT IS PERSON-GRAINED, and that is the truth rather than a shortcut: a lone IN is by
 * definition NOT in a `punch_pair`, so there is no contract on the evidence to read, and a
 * man with two contracts on one date has one unpaired punch that belongs to both of his
 * rows. T-4's `PersonDayAlert` already answers the same question at the same granularity
 * (`day-facts.ts:352-358` groups by person over the person's contracts), so T-1 and T-4
 * agree by construction instead of by coincidence.
 *
 * KINDS ARE NAMED, NOT `ANY OPEN ITEM`. An `roster_mismatch` is an open item about a
 * person's day and putting `has_open_evidence` on a cell for it would tell a supervisor
 * that a machine punch is unpaired when nothing is unpaired; R6 names these two because
 * they are the two that mean «evidence exists that is not a segment».
 */
export async function loadOpenEvidence(
  ctx: ScopeContext,
  personIds: readonly string[],
  from: string,
  to: string,
): Promise<Set<string>> {
  const open = new Set<string>()
  if (personIds.length === 0) return open

  const query = scopedByLegalEntity(
    {
      text: `
        SELECT pe.person_id, to_char(pe.entry_date_provisional, 'YYYY-MM-DD') AS date
          FROM review_queue_item q
          JOIN punch_event pe ON pe.id = q.subject_ref ->> 'punch_event_id'
         WHERE q.kind = ANY($1::text[])
           AND q.status <> 'resolved'
           AND pe.person_id = ANY($2::text[])
           AND pe.entry_date_provisional BETWEEN $3::date AND $4::date
      `,
      values: [[...OPEN_EVIDENCE_KINDS], personIds, from, to],
    },
    ctx,
    'q.legal_entity_id',
  )
  const { rows } = await appPool().query<{ person_id: string; date: string }>(
    query.text,
    query.values,
  )
  for (const row of rows) open.add(`${row.person_id}|${row.date}`)
  return open
}
