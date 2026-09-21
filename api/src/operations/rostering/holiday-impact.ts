import type { HolidayImpact, HolidayImpactTier } from '@tajwal/contracts'
import type { Queryable } from './calendar-support.js'

/**
 * A-8's impact of changing a holiday BLOCK (PD-482) — `GET /holidays/{id}/impact`, and the
 * warning the UI shows before an edit, an archive or an unconfirm. Live, never stored: the
 * same walk is run here and again inside the route's own transaction, so a month that
 * became paid between the warning and the click is caught by the lock rather than by a
 * number on a screen.
 *
 * The block is the rows sharing a `block_id` within a calendar, or the single row whose
 * `block_id` IS NULL. Both `holidayBlockImpact` (by any member id) and `holidayDateImpact`
 * (a date that carries no holiday row yet — `PUT /holidays/{id}` moving its date) exist so
 * the lock and the read answer from ONE set of definitions.
 *
 * The tier ladder is ordered and each tier includes everything below it:
 *
 *   none · rosters · calculations · payroll_unpaid · payroll_paid
 *
 * `payroll_paid` is the only lock. A `payroll_unpaid` slip is a number somebody will
 * recompute; a settled one is money already out, and after that the path is فروقات or a
 * reopen, never a calendar edit.
 */

type ImpactPair = { legalEntityId: string; date: string }

type BlockMemberRow = {
  id: string
  block_id: string | null
  calendar_id: string
  legal_entity_id: string
  date: string
}

const blockKeyOf = (row: { calendar_id: string; block_id: string | null; id: string }): string =>
  `${row.calendar_id}\u0000${row.block_id ?? row.id}`

/**
 * Every member of every block the given ids select. A `block_id` row brings its whole
 * block; a `block_id IS NULL` row is a block of one. Throws `holiday <id> does not exist`
 * for an unknown id, which the controller's `notFoundOn404` renders as a 404.
 */
async function blockMembers(
  queryable: Queryable,
  holidayIds: readonly string[],
): Promise<BlockMemberRow[]> {
  const seeds = (
    await queryable.query<BlockMemberRow>(
      `SELECT h.id, h.block_id, h.calendar_id, hc.legal_entity_id,
              to_char(h.date, 'YYYY-MM-DD') AS date
         FROM holiday h JOIN holiday_calendar hc ON hc.id = h.calendar_id
        WHERE h.id = ANY($1::text[])`,
      [[...holidayIds]],
    )
  ).rows
  if (seeds.length === 0) {
    throw new Error(`holiday ${holidayIds[0] ?? ''} does not exist`)
  }

  const selected = new Set(seeds.map(blockKeyOf))
  const blockIds = [
    ...new Set(seeds.map((row) => row.block_id).filter((blockId): blockId is string => blockId !== null)),
  ]
  const nullBlockIds = seeds.filter((row) => row.block_id === null).map((row) => row.id)

  const { rows } = await queryable.query<BlockMemberRow>(
    `SELECT h.id, h.block_id, h.calendar_id, hc.legal_entity_id,
            to_char(h.date, 'YYYY-MM-DD') AS date
       FROM holiday h JOIN holiday_calendar hc ON hc.id = h.calendar_id
      WHERE h.block_id = ANY($1::text[]) OR h.id = ANY($2::text[])
      ORDER BY h.date`,
    [blockIds, nullBlockIds],
  )
  return rows.filter((row) => selected.has(blockKeyOf(row)))
}

async function countOf(queryable: Queryable, text: string, values: readonly unknown[]): Promise<number> {
  const { rows } = await queryable.query<{ count: number }>(text, [...values])
  return Number(rows[0]?.count ?? 0)
}

/**
 * The five definitions over a set of (legal entity, date) pairs. One body so the impact
 * endpoint, the update lock and the unconfirm lock cannot drift.
 *
 * `affected_pattern_count` and the affected contracts use the SAME joins the rest of the
 * module uses: a live pattern (`retired_at IS NULL`) in the calendar's own legal entity,
 * and `pattern_assignment` half-open on the date (`missingRecognitionWarnings()`'
 * predicate, `holiday.service.ts`). `day_classification.entry_date` +
 * `employment_contract_id` are the classification table's own keys (0400), so the count
 * needs no person join.
 */
async function computeImpact(
  queryable: Queryable,
  pairs: readonly ImpactPair[],
  holidayIds: readonly string[],
  blockId: string | null,
): Promise<HolidayImpact> {
  const dates = [...new Set(pairs.map((pair) => pair.date))].toSorted()
  const legalEntities = pairs.map((pair) => pair.legalEntityId)
  const dateValues = pairs.map((pair) => pair.date)
  const months = [...new Set(dates.map((date) => date.slice(0, 7)))].toSorted()

  let affectedPatternCount = 0
  let affectedContractIds: string[] = []
  if (pairs.length > 0) {
    affectedPatternCount = await countOf(
      queryable,
      `SELECT count(DISTINCT rp.id)::int AS count
         FROM unnest($1::text[], $2::date[]) AS subj(legal_entity_id, d)
         JOIN pattern_day pd ON pd.date = subj.d AND pd.day_kind = 'public_holiday'
         JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
                               AND rp.legal_entity_id = subj.legal_entity_id
                               AND rp.retired_at IS NULL`,
      [legalEntities, dateValues],
    )
    affectedContractIds = (
      await queryable.query<{ id: string }>(
        `SELECT DISTINCT ec.id
           FROM unnest($1::text[], $2::date[]) AS subj(legal_entity_id, d)
           JOIN pattern_assignment pa
             ON pa.valid_from <= subj.d AND (pa.valid_to IS NULL OR subj.d < pa.valid_to)
           JOIN roster_pattern rp
             ON rp.id = pa.roster_pattern_id AND rp.retired_at IS NULL
            AND rp.legal_entity_id = subj.legal_entity_id
           JOIN employment_contract ec ON ec.id = pa.employment_contract_id`,
        [legalEntities, dateValues],
      )
    ).rows.map((row) => row.id)
  }

  const classifiedDayCount =
    affectedContractIds.length === 0 || dates.length === 0
      ? 0
      : await countOf(
          queryable,
          `SELECT count(*)::int AS count
             FROM day_classification
            WHERE entry_date = ANY($1::date[]) AND employment_contract_id = ANY($2::text[])`,
          [dates, affectedContractIds],
        )

  let paidPayslipCount = 0
  let unpaidPayslipCount = 0
  let paidPeriodRefs: string[] = []
  if (affectedContractIds.length > 0 && months.length > 0) {
    const { rows } = await queryable.query<{ status: string; period_ref: string; count: number }>(
      `SELECT status, period_ref::text AS period_ref, count(*)::int AS count
         FROM payslip
        WHERE employment_contract_id = ANY($1::text[]) AND period_ref = ANY($2::text[])
        GROUP BY status, period_ref`,
      [affectedContractIds, months],
    )
    for (const row of rows) {
      if (row.status === 'settled') {
        paidPayslipCount += Number(row.count)
        paidPeriodRefs.push(row.period_ref)
      } else {
        unpaidPayslipCount += Number(row.count)
      }
    }
    paidPeriodRefs = [...new Set(paidPeriodRefs)].toSorted()
  }

  const tier: HolidayImpactTier =
    paidPayslipCount > 0
      ? 'payroll_paid'
      : unpaidPayslipCount > 0
        ? 'payroll_unpaid'
        : classifiedDayCount > 0
          ? 'calculations'
          : affectedPatternCount > 0
            ? 'rosters'
            : 'none'

  return {
    block_id: blockId,
    holiday_ids: [...new Set(holidayIds)].toSorted(),
    dates,
    tier,
    affected_pattern_count: affectedPatternCount,
    affected_contract_count: affectedContractIds.length,
    classified_day_count: classifiedDayCount,
    unpaid_payslip_count: unpaidPayslipCount,
    paid_payslip_count: paidPayslipCount,
    paid_period_refs: paidPeriodRefs,
    locked: tier === 'payroll_paid',
  }
}

/**
 * `GET /holidays/{id}/impact` — the WHOLE block of every id given, and the union of their
 * blocks when several are given (`POST /holidays/unconfirm` computes one impact over every
 * selected block). `block_id` is the block's own id when exactly one block is selected and
 * `null` otherwise — a union is not a block.
 */
export async function holidayBlockImpact(
  queryable: Queryable,
  holidayIds: readonly string[],
): Promise<HolidayImpact> {
  const ids = [...new Set(holidayIds)]
  const members = await blockMembers(queryable, ids)
  const keys = new Set(members.map(blockKeyOf))
  const blockId = keys.size === 1 ? (members[0]?.block_id ?? null) : null
  return await computeImpact(
    queryable,
    members.map((row) => ({ legalEntityId: row.legal_entity_id, date: row.date })),
    members.map((row) => row.id),
    blockId,
  )
}

/**
 * The impact of the dates a block WOULD occupy — the one-day block a `PUT /holidays/{id}`
 * moves its date to. The date may carry no holiday row at all yet, so it cannot be
 * resolved by id; the legal entity comes from the target calendar.
 */
export async function holidayDateImpact(
  queryable: Queryable,
  legalEntityId: string,
  dateStrings: readonly string[],
): Promise<HolidayImpact> {
  const dates = [...new Set(dateStrings)]
  return await computeImpact(
    queryable,
    dates.map((date) => ({ legalEntityId, date })),
    [],
    null,
  )
}
