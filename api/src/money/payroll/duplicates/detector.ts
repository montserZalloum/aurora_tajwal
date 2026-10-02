import {
  effectiveSegmentPredicateForDay,
  raiseQueueItems,
  resolveQueueSlaForEntity,
  type QueueItemSla,
} from '../../../operations/attendance/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { DuplicateDetector } from '../index.js'

/**
 * P5-T14 — the INV-4 DETECTIVE half (spec §2.20, PRD §5.5.8, gate.md §2.1 row 2).
 *
 *   > Per period: any `attendance_record_id` appearing on more than one payable line,
 *   > or any person-day paid on two records describing the same hours across
 *   > statements, is checked against `internal_transfer`; unexplained ⇒ a
 *   > `cross_statement_duplicate` queue item. Per-record uniqueness
 *   > (`UNIQUE(attendance_record_id)` on derived payable lines) is the PREVENTIVE half.
 *
 * THIS SERVICE IS THE DETECTIVE HALF, NAMED AS SUCH. 0504's partial unique index
 * `payslip_line_one_payable_per_record` is the preventive rail: two payable lines for
 * one record cannot exist, and it is tested in `inv-04-per-record-unique.spec.ts`.
 * This detector is the half a constraint cannot express: the same hours paid on TWO
 * DIFFERENT records of one person across statements — a shape the per-record index
 * never sees, because the two lines name two different records.
 *
 * TWO QUERIES, ONE VERDICT.
 *   (1) LINES. Every `attendance_record_id` on more than one PAYABLE line across the
 *       period's slips (`payslip_line` joins `payslip` by `period_ref`).
 *   (2) SEGMENTS. Every person-day whose EFFECTIVE segments (R3/R7's single predicate)
 *       OVERLAP in time across two of that person's CONTRACTS (the «different statements»
 *       the spec names) — «the same moment paid on two records across statements».
 *       PD-673 §12.2 rebased this half onto segment overlap: it used to compare EQUAL
 *       PAYABLE SECONDS, which is a coincidence rather than a defect and tripped on the
 *       legitimate cross-contract split shift D7/R1 exist to support.
 * A group is EXPLAINED when an `internal_transfer` for the person names any of its
 * records in `source_attendance_record_ids` — the recorded move (§2.15). Anything
 * unexplained raises ONE `cross_statement_duplicate` per `(person, entry_date)`
 * (`subjectRefKeysFor`'s own subject, `attendance/queue.ts`), with the record ids, the
 * slip ids and the amounts as evidence. Returns the item ids.
 *
 * STATUS READING (PD-398). Spec §2.20 says a move is an APPLIED `internal_transfer`, and
 * 0511's `internal_transfer_applied_is_complete` makes an applied transfer carry both
 * slips — so a move is explained only once the periods have run and the transfer was
 * applied against their slips; a draft explains nothing, a void transfer is evidence.
 */

type DuplicateGroup = {
  personId: string
  entryDate: string
  legalEntityId: string
  recordIds: Set<string>
  payslipIds: Set<string>
  amounts: Set<string>
  payableSeconds: number | null
  /**
   * PD-673 R1/R7 — the EFFECTIVE SEGMENTS that overlap, and the overlapping seconds.
   * Evidence, not a second source of truth: the group's own verdict is the overlap, and
   * these are the rows a supervisor opens to judge it.
   */
  segmentIds: Set<string>
  overlapSeconds: number | null
}

function groupKey(personId: string, entryDate: string): string {
  return `${personId}|${entryDate}`
}

function groupOf(
  groups: Map<string, DuplicateGroup>,
  row: { person_id: string; entry_date: string; legal_entity_id: string; payable_seconds: number | null },
): DuplicateGroup {
  const key = groupKey(row.person_id, row.entry_date)
  const existing = groups.get(key)
  if (existing) return existing
  const created: DuplicateGroup = {
    personId: row.person_id,
    entryDate: row.entry_date,
    legalEntityId: row.legal_entity_id,
    recordIds: new Set(),
    payslipIds: new Set(),
    amounts: new Set(),
    payableSeconds: row.payable_seconds,
    segmentIds: new Set(),
    overlapSeconds: null,
  }
  groups.set(key, created)
  return created
}

type SlaMap = Map<string, QueueItemSla>

/** The `queue_sla` the entity resolves for this kind, or the honest null shape. */
async function slaForEntity(tx: Tx, legalEntityId: string): Promise<QueueItemSla> {
  const nullShape: QueueItemSla = {
    dueAfterHours: null,
    escalatesToRoleId: null,
    blocksClose: false,
    queueSlaRuleId: null,
  }
  const { rows } = await tx.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [legalEntityId],
  )
  const code = rows[0]?.code
  if (!code) return nullShape
  try {
    const resolved = await resolveQueueSlaForEntity(code, 'cross_statement_duplicate')
    if (!resolved) return nullShape
    let escalatesToRoleId: string | null = null
    const roleCode = resolved.sla.escalates_to_role
    if (roleCode) {
      const { rows: roles } = await tx.query<{ id: string }>(
        'SELECT id FROM role WHERE code = $1',
        [roleCode],
      )
      escalatesToRoleId = roles[0]?.id ?? null
    }
    return {
      dueAfterHours: resolved.sla.due_after_hours,
      escalatesToRoleId,
      blocksClose: resolved.sla.blocks_close,
      queueSlaRuleId: resolved.ruleId,
    }
  } catch {
    // No active rule layer (an in-process probe): the item is still the outcome.
    return nullShape
  }
}

async function slasFor(tx: Tx, entityIds: readonly string[]): Promise<SlaMap> {
  const map: SlaMap = new Map()
  for (const entityId of new Set(entityIds)) {
    map.set(entityId, await slaForEntity(tx, entityId))
  }
  return map
}

const OPEN_ITEM_ID_SQL = `SELECT id FROM review_queue_item
   WHERE kind = 'cross_statement_duplicate' AND legal_entity_id = $1 AND status <> 'resolved'
     AND subject_ref = jsonb_build_object('person_id', $2::text, 'entry_date', $3::text)
   ORDER BY detected_at DESC LIMIT 1`

export function createDuplicateDetector(): DuplicateDetector {
  return {
    async detect(
      input: { periodRef: string },
      _ctx: WriteContext,
    ): Promise<{ queueItemIds: string[] }> {
      return inTransaction(async (tx) => {
        const groups = new Map<string, DuplicateGroup>()

        // (1) LINES — one record on more than one payable line of the period's slips.
        const { rows: lineRows } = await tx.query<{
          attendance_record_id: string
          person_id: string
          entry_date: string
          legal_entity_id: string
          payable_seconds: number
          payslip_ids: string[]
          amounts: string[]
        }>(
          `SELECT l.attendance_record_id,
                  ar.person_id, to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date,
                  ar.legal_entity_id, ar.payable_seconds,
                  array_agg(DISTINCT l.payslip_id) AS payslip_ids,
                  array_agg(DISTINCT l.amount::text) AS amounts
             FROM payslip_line l
             JOIN payslip p ON p.id = l.payslip_id
             JOIN attendance_record ar ON ar.id = l.attendance_record_id
            WHERE l.payable = true AND l.attendance_record_id IS NOT NULL
              AND p.period_ref = $1
            GROUP BY l.attendance_record_id, ar.person_id, ar.entry_date,
                     ar.legal_entity_id, ar.payable_seconds
           HAVING count(DISTINCT l.payslip_id) > 1`,
          [input.periodRef],
        )
        for (const row of lineRows) {
          const group = groupOf(groups, row)
          group.recordIds.add(row.attendance_record_id)
          for (const id of row.payslip_ids) group.payslipIds.add(id)
          for (const amount of row.amounts) group.amounts.add(amount)
        }

        // (2) SEGMENT OVERLAP — the same INSTANT on two contracts across statements.
        //
        // PD-673 §12.2 (`duplicates detector`): this half used to compare EQUAL PAYABLE
        // SECONDS on one date across contracts, which is not what the spec asks for and is
        // wrong under the target model. Equal seconds are a coincidence — a legitimate
        // cross-contract SPLIT SHIFT (`08:00→12:00` on one contract, `12:00→16:00` on
        // another) is the same shape the segment model exists to support (D7/R1), and it
        // tripped this detector on purpose. What actually double-pays a person is the same
        // MOMENT counted twice, so the test is now the one the plan names: an OVERLAP of
        // EFFECTIVE segments across two of the person's contracts.
        //
        // `effectiveSegmentPredicateForDay` is R3's/R7's single definition of «effective»
        // — attributed, not superseded, not held, complete — read through the module barrel
        // so a second copy of the definition cannot drift here. The half-open `[)` range is
        // the same one R1's segments are stored as, so a back-to-back split shift (12:00
        // shared endpoint) is NOT an overlap and a true one still is.
        //
        // The 60-second floor is inherited from the detector's own pre-existing shape of
        // argument: an overlap of a handful of seconds is a device clock skew, not money.
        const { rows: dayRows } = await tx.query<{
          person_id: string
          entry_date: string
          legal_entity_id: string
          segment_ids: string[]
          overlap_seconds: number
        }>(
          `SELECT a.person_id, to_char(a.entry_date, 'YYYY-MM-DD') AS entry_date,
                  a.legal_entity_id,
                  array_agg(DISTINCT a.id) AS segment_ids,
                  max(overlap)::bigint AS overlap_seconds
             FROM (
               SELECT pa.id, pa.person_id, pa.entry_date, pa.legal_entity_id,
                      GREATEST(0,
                        LEAST(EXTRACT(EPOCH FROM pa.out_at), EXTRACT(EPOCH FROM pb.out_at))
                        - GREATEST(EXTRACT(EPOCH FROM pa.in_at), EXTRACT(EPOCH FROM pb.in_at))
                      ) AS overlap
                 FROM punch_pair pa
                 JOIN punch_pair pb
                   ON pb.person_id = pa.person_id
                  AND pb.id <> pa.id
                  AND pb.employment_contract_id <> pa.employment_contract_id
                  AND tstzrange(pa.in_at, pa.out_at, '[)')
                      && tstzrange(pb.in_at, pb.out_at, '[)')
                  AND ${effectiveSegmentPredicateForDay('pa')}
                  AND ${effectiveSegmentPredicateForDay('pb')}
                WHERE pa.employment_contract_id IS NOT NULL
                  AND to_char(pa.entry_date, 'YYYY-MM') = $1
             ) a
            WHERE overlap >= 0.06
            GROUP BY a.person_id, a.entry_date, a.legal_entity_id`,
          [input.periodRef],
        )
        for (const row of dayRows) {
          const group = groupOf(groups, { ...row, payable_seconds: null })
          for (const id of row.segment_ids) group.segmentIds.add(id)
          group.overlapSeconds = row.overlap_seconds
          // The attendance records the two contracts hold for that day, so the APPLIED
          // `internal_transfer` explanation below still has record ids to name.
          const { rows: records } = await tx.query<{ id: string }>(
            `SELECT id FROM attendance_record
              WHERE person_id = $1 AND entry_date = $2::date`,
            [row.person_id, row.entry_date],
          )
          for (const record of records) group.recordIds.add(record.id)
          const { rows: priced } = await tx.query<{ payslip_id: string; amount: string }>(
            `SELECT DISTINCT l.payslip_id, l.amount::text AS amount
               FROM payslip_line l
              WHERE l.payable = true AND l.attendance_record_id = ANY($1::text[])`,
            [records.map((record) => record.id)],
          )
          for (const price of priced) {
            group.payslipIds.add(price.payslip_id)
            group.amounts.add(price.amount)
          }
        }

        if (groups.size === 0) return { queueItemIds: [] }

        // EXPLAINED when an APPLIED `internal_transfer` for the person names a moved
        // record (spec §2.20, PD-398) — a draft explains nothing.
        const unexplained: DuplicateGroup[] = []
        for (const group of groups.values()) {
          const { rows: explained } = await tx.query<{ one: number }>(
            `SELECT 1 AS one FROM internal_transfer
              WHERE person_id = $1 AND status = 'applied'
                AND source_attendance_record_ids && $2::text[]
              LIMIT 1`,
            [group.personId, [...group.recordIds]],
          )
          if (explained.length === 0) unexplained.push(group)
        }
        if (unexplained.length === 0) return { queueItemIds: [] }

        const slas = await slasFor(
          tx,
          unexplained.map((group) => group.legalEntityId),
        )
        for (const group of unexplained) {
          await raiseQueueItems(
            tx,
            [
              {
                kind: 'cross_statement_duplicate',
                subjectRef: { person_id: group.personId, entry_date: group.entryDate },
                evidence: {
                  record_ids: [...group.recordIds],
                  payslip_ids: [...group.payslipIds],
                  amounts: [...group.amounts],
                  payable_seconds: group.payableSeconds,
                  segment_ids: [...group.segmentIds],
                  overlap_seconds: group.overlapSeconds,
                },
                personId: group.personId,
                period: input.periodRef,
                legalEntityId: group.legalEntityId,
                severity: 'normal',
              },
            ],
            (_kind) =>
              slas.get(group.legalEntityId) ?? {
                dueAfterHours: null,
                escalatesToRoleId: null,
                blocksClose: false,
                queueSlaRuleId: null,
              },
          )
        }

        const ids: string[] = []
        for (const group of unexplained) {
          const { rows } = await tx.query<{ id: string }>(OPEN_ITEM_ID_SQL, [
            group.legalEntityId,
            group.personId,
            group.entryDate,
          ])
          if (rows[0]) ids.push(rows[0].id)
        }
        return { queueItemIds: ids }
      })
    },
  }
}
