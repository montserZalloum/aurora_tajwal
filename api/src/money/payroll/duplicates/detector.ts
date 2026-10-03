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
 *   (2) RECORDS, LEGACY ROWS ONLY. Every person-day with two `attendance_record` rows of one
 *       person on one `entry_date`, from different CONTRACTS (the «different statements» the
 *       spec names), with equal payable seconds and a classified basic on BOTH — «two
 *       records describing the same hours across statements» — AND at least one of the two
 *       records carrying NO effective segment.
 *
 *       WHY THE LEGACY RESTRICTION (PD-673 WS-C1). Migration 1151 makes two effective,
 *       attributed segments of one person unable to overlap, and an overlapping device pair
 *       now arrives HELD with a critical `segment_conflict`. So an overlap detector is dead
 *       code on post-cut-over data: the constraint and the arrival path own it, and a day
 *       where both records have effective segments raises NOTHING here on purpose. What is
 *       left is the pre-cut-over corpus — `times_unknown` totals rows and records with no
 *       pair (R4/R12 keep them readable until WS-G) — which the constraint cannot police
 *       because it has no segments to police. The guard is «at least ONE», not «neither»:
 *       one straggler totals row beside a real segment day is still worth a look.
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

        // (2) RECORDS — the same hours on two records across statements, LEGACY ROWS ONLY.
        //
        // PD-673 WS-C1 changed what this half is FOR. Migration 1151 makes two EFFECTIVE,
        // ATTRIBUTED segments of one person unable to overlap at all — an EXCLUDE constraint,
        // deferred — and an overlapping device pair now arrives HELD with a critical
        // `segment_conflict` (`segments/segment-arrival.ts`). So for post-cut-over data the
        // overlap is owned by the constraint and the arrival path, and a detector query
        // hunting for overlapping segments can never match: it would be dead code asserting
        // an impossibility. A day where BOTH records carry effective segments therefore raises
        // NOTHING here, deliberately, and the two owner paths own it.
        //
        // What is left for this detector is the LEGACY corpus: pre-cut-over person-days whose
        // rows are totals rather than segments — `times_unknown` hours, or a record with no
        // pair at all (R4/R12 keep those readable until WS-G). Those rows have no segments
        // for the constraint to police, so two of them across two contracts describing the
        // same hours is exactly the «two records describing the same hours across statements»
        // this detector was written for, and the ORIGINAL equal-payable-seconds heuristic is
        // the right test for it: without instants there is nothing else to compare.
        //
        // The legacy guard is «at least ONE of the two records has no effective segment on
        // that date» — NOT «neither». One straggler totals row beside a real segment day is
        // still a legacy duplicate worth a supervisor's eye, and requiring both would let
        // exactly that case through.
        //
        // `effectiveSegmentPredicateForDay` is R3's/R7's single definition of «effective»
        // (attributed, not superseded, not held, complete), read through the module barrel so
        // this legacy guard cannot drift from the eleven other readers.
        //
        // ...AND, SINCE THE IMMEDIATE CUT-OVER (owner, 3 Oct), THE OTHER SHAPE THE SAME
        // BUSINESS HARM STILL TAKES. With `segments_required_from = '2000-01-01'` there is no
        // legacy row left anywhere, so on its own the guard above matches nothing and this
        // detector is dead — and the harm PRD-INV-4 names («the same hours paid twice across
        // two records/statements») is NOT gone. It moved.
        //
        // R7 removed the OVERLAP, not the DUPLICATE. Two effective segments of one person
        // cannot cover the same minutes (1151 refuses it, and a device overlap arrives HELD
        // with a `segment_conflict`), but a device file ingested twice — the same
        // `import_batch_id` attributed once to each of two contracts — produces two records
        // whose segments are SEQUENTIAL, so the constraint is satisfied, both are priced, and
        // one shift is paid twice in two statements. Nothing else in the model catches that:
        // the exclusion constraint is about the clock, and the arrival path is about ONE pair
        // meeting an existing segment, not one file landing on two contracts.
        //
        // So the post-cut-over half asks the question R7 leaves open: do these two records'
        // effective segments come from the SAME IMPORTED STATEMENT? A legitimate cross-contract
        // split shift does not — two shifts are two imports, or two devices, or one device and
        // one typed segment — and the study's own WS-F list requires exactly that negative
        // control («a legitimate cross-contract split shift raises nothing»). `IS NOT NULL` is
        // load-bearing: two segments with no batch are two segments of unknown provenance, and
        // «unknown» is not «the same file».
        const { rows: dayRows } = await tx.query<{
          person_id: string
          entry_date: string
          legal_entity_id: string
          payable_seconds: number
          record_ids: string[]
          peer_ids: string[]
        }>(
          `SELECT a.person_id, to_char(a.entry_date, 'YYYY-MM-DD') AS entry_date,
                  a.legal_entity_id, a.payable_seconds,
                  array_agg(DISTINCT a.id) AS record_ids,
                  array_agg(DISTINCT b.id) AS peer_ids
             FROM attendance_record a
             JOIN attendance_record b
               ON b.person_id = a.person_id
              AND b.entry_date = a.entry_date
              AND b.id <> a.id
              AND b.employment_contract_id <> a.employment_contract_id
              AND b.payable_seconds = a.payable_seconds
              AND b.payable_seconds > 0
             JOIN day_classification da
               ON da.attendance_record_id = a.id AND da.basic_seconds > 0
             JOIN day_classification db
               ON db.attendance_record_id = b.id AND db.basic_seconds > 0
            WHERE to_char(a.entry_date, 'YYYY-MM') = $1
              AND (
                -- The legacy corpus, kept readable until WS-G: at least ONE of the two records
                -- carries no effective segment, so there are no instants for 1151 to compare
                -- and «the same hours twice» is all there is to go on.
                NOT EXISTS (
                  SELECT 1 FROM punch_pair pa
                   WHERE pa.employment_contract_id = a.employment_contract_id
                     AND pa.entry_date = a.entry_date
                     AND ${effectiveSegmentPredicateForDay('pa')}
                )
                OR NOT EXISTS (
                  SELECT 1 FROM punch_pair pb
                   WHERE pb.employment_contract_id = b.employment_contract_id
                     AND pb.entry_date = b.entry_date
                     AND ${effectiveSegmentPredicateForDay('pb')}
                )
                -- Post-cut-over: ONE IMPORTED FILE, TWO CONTRACTS. R7 makes this reachable
                -- rather than impossible — the two windows are sequential, so 1151 is happy —
                -- and nothing else raises it.
                OR EXISTS (
                  SELECT 1
                    FROM punch_pair pa
                    JOIN punch_pair pb
                      ON pb.import_batch_id = pa.import_batch_id
                     AND pb.employment_contract_id <> pa.employment_contract_id
                   WHERE pa.employment_contract_id = a.employment_contract_id
                     AND pa.entry_date = a.entry_date
                     AND pa.import_batch_id IS NOT NULL
                     AND pb.employment_contract_id = b.employment_contract_id
                     AND pb.entry_date = b.entry_date
                     AND ${effectiveSegmentPredicateForDay('pa')}
                     AND ${effectiveSegmentPredicateForDay('pb')}
                )
              )
            GROUP BY a.person_id, a.entry_date, a.legal_entity_id, a.payable_seconds`,
          [input.periodRef],
        )
        for (const row of dayRows) {
          const group = groupOf(groups, row)
          for (const id of [...row.record_ids, ...row.peer_ids]) group.recordIds.add(id)
          // The slips and amounts, when the records were priced at all.
          const { rows: priced } = await tx.query<{ payslip_id: string; amount: string }>(
            `SELECT DISTINCT l.payslip_id, l.amount::text AS amount
               FROM payslip_line l
              WHERE l.payable = true AND l.attendance_record_id = ANY($1::text[])`,
            [[...row.record_ids, ...row.peer_ids]],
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
