import { refreshMeasuredQueueEvidence } from '../queues/evidence.js'
import {
  QUEUE_KIND_LIFECYCLE,
  subjectRefKeysFor,
  type QueueKind,
  type MeasuredQueueKind,
  type QueueSeverity,
  type SubjectRefByQueueKind,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { Tx } from '../../../platform/db/tx.js'

type Queryable = Pick<Tx, 'query'>

const QUANTITY_REFRESH_KINDS: ReadonlySet<QueueKind> = new Set([
  'roster_mismatch', 'over_20h_span', 'over_16h_person_day', 'over_24h_person_day',
  'geographic_implausibility', 'cross_statement_duplicate', 'negative_rest_gap',
  'sick_leave_attendance_conflict',
])

/** One kind's resolved SLA — or the all-null/false shape a caller uses when no rule set is
 *  active (`resolveCleaningParameters`'s sibling, `resolveQueueSlaFor`, returns `null` in
 *  that case; the writer below is what turns that into the row's FOUR SLA columns).
 *
 *  `dueAfterHours` AND NOT A COMPUTED `dueAt` (P3-FIX-05). `spec.md`'s formula is
 *  `due_at = detected_at + queue_sla.due_after_hours`, and `detected_at` is `DEFAULT now()`
 *  (`0302:80`) — the TRANSACTION's clock. A caller that computed the instant from
 *  `Date.now()` straddled two clocks, so the stated identity held only to within however
 *  long the pass took to reach the INSERT. The interval is added in SQL below, against the
 *  row's own `detected_at`, so the formula is exact and `aged_since` (`0302:83`, also
 *  `DEFAULT now()`, and required equal to `detected_at` on creation by `0302:81-82`) stays
 *  equal to it without being written at all. */
export type QueueItemSla = {
  dueAfterHours: number | null
  escalatesToRoleId: string | null
  blocksClose: boolean
  /** The `queue_sla` rule that answered — `review_queue_item.queue_sla_rule_id`, the
   *  «لماذا هذا الرقم» handle 0302:10-12 resolves AT DETECTION. NULL only when no rule set
   *  is active, which is the same condition that makes the other three null/false. */
  queueSlaRuleId: string | null
}

export type QueueItemWrite<K extends QueueKind> = {
  kind: K
  subjectRef: SubjectRefByQueueKind[K]
  evidence: Record<string, unknown>
  personId?: string | null
  siteId?: string | null
  departmentId?: string | null
  importBatchId?: string | null
  period?: string | null
  severity?: QueueSeverity
  /** A domain invariant may force a close blocker irrespective of the mutable queue SLA. */
  blocksCloseOverride?: boolean
  /** CONVENTIONS §3 — the batch's own `legal_entity_id`. Every caller already holds it;
   *  omitting it lets the column default silently land the ticket in the wrong entity. */
  legalEntityId: string
}

/**
 * Raises one `review_queue_item` per write, `INSERT … ON CONFLICT DO NOTHING` against
 * `review_queue_item_one_open_per_subject` (the partial UNIQUE on `(legal_entity_id, kind,
 * subject_key) WHERE status <> 'resolved'`, widened by P3-FIX-08/PD-251 so one entity's open
 * item never suppresses another's) — a detector re-running over the same import raises one
 * row per entity, not a duplicate open item.
 *
 * `subject_ref` is built from `subjectRefKeysFor(kind)` EXACTLY — no extra key, because an
 * extra key is a different `subject_key` (`md5(subject_ref::text)`) and therefore a
 * duplicate open item under a different digest.
 *
 * P4-FIX-15 — ONE INSERT for the whole batch. The per-item round trip was the point the
 * 62-record red spec measured; a classification run that opens 62 items now pays one
 * statement, and `due_at` is still computed against the row's own `detected_at`-clock
 * (`now()`), never a JS instant (P3-FIX-05). `slaFor` is still called per item, but the
 * run's caller hands it a memoized map, so the `queue_sla` rule and its role are resolved
 * once per kind per run rather than once per item.
 *
 * This lane does NOT own reading, assigning, deferring, escalating or resolving items — that
 * is P3-T09's `QueueService`.
 */
export async function raiseQueueItems(
  tx: Queryable,
  items: readonly QueueItemWrite<QueueKind>[],
  slaFor: (kind: QueueKind) => QueueItemSla,
): Promise<number> {
  if (items.length === 0) return 0
  // QUEUE_KIND_LIFECYCLE: a dormant kind has no re-check and no classification yet. Wiring a
  // raiser for one means classifying it first (measured → its re-check, or decision).
  const dormant = items.find((item) => QUEUE_KIND_LIFECYCLE[item.kind].lifecycle === 'dormant')
  if (dormant) {
    throw new Error(
      `raiseQueueItems: ${dormant.kind} is dormant in QUEUE_KIND_LIFECYCLE — classify it (measured + re-check, or decision) before raising it`,
    )
  }

  const payload = items.map((item, ord) => {
    const keys = subjectRefKeysFor(item.kind, item.subjectRef)
    const subjectRef: Record<string, unknown> = {}
    for (const key of keys) {
      subjectRef[key as string] = (item.subjectRef as Record<string, unknown>)[key as string]
    }
    const sla = slaFor(item.kind)
    return {
      id: ulid(),
      legal_entity_id: item.legalEntityId,
      kind: item.kind,
      subject_ref: subjectRef,
      evidence: item.evidence,
      person_id: item.personId ?? null,
      site_id: item.siteId ?? null,
      department_id: item.departmentId ?? null,
      import_batch_id: item.importBatchId ?? null,
      period: item.period ?? null,
      severity: item.severity ?? 'normal',
      due_after_hours: sla.dueAfterHours,
      escalates_to_role_id: sla.escalatesToRoleId,
      blocks_close: item.blocksCloseOverride ?? sla.blocksClose,
      queue_sla_rule_id: sla.queueSlaRuleId,
      ord,
    }
  })

  // PD-723 (1192): an item about a punch carries the punch's CURRENT identity, whatever the
  // raiser passed. The punch is read FOR SHARE, so a raise and a concurrent identity change
  // (resolution, badge reprocess, merge) serialise on the punch row: either this raise sees
  // the committed person, or the change's trigger sees this committed item. The punch's entry
  // date goes into `evidence.entry_date` (T-7's date label; 1188's shape). The department
  // is the person's single contract department at the item's site on the entry date; a
  // raiser that knows the department itself (geographic_implausibility) keeps its own.
  const punchKeyed = payload.filter((row) => typeof row.subject_ref['punch_event_id'] === 'string')
  if (punchKeyed.length > 0) {
    const { rows: identities } = await tx.query<{
      ord: number
      person_id: string | null
      department_id: string | null
      entry_date: string | null
    }>(
      `SELECT r.ord, pe.person_id, to_char(pe.entry_date_provisional, 'YYYY-MM-DD') AS entry_date,
              public.punch_residue_department_id(
                r.legal_entity_id, pe.person_id, r.site_id, pe.entry_date_provisional
              ) AS department_id
         FROM jsonb_to_recordset($1::jsonb) AS r(
           ord int, legal_entity_id text, punch_event_id text, site_id text)
         JOIN punch_event pe ON pe.id = r.punch_event_id AND pe.legal_entity_id = r.legal_entity_id
        ORDER BY pe.id, r.ord
          FOR SHARE OF pe`,
      [JSON.stringify(punchKeyed.map((row) => ({
        ord: row.ord,
        legal_entity_id: row.legal_entity_id,
        punch_event_id: row.subject_ref['punch_event_id'],
        site_id: row.site_id,
      })))],
    )
    for (const identity of identities) {
      const row = payload[identity.ord]
      if (!row) continue
      row.person_id = identity.person_id
      row.department_id = row.department_id ?? identity.department_id
      if (identity.entry_date !== null && row.evidence['entry_date'] === undefined) {
        row.evidence = { ...row.evidence, entry_date: identity.entry_date }
      }
    }
  }

  // ON CONFLICT … DO UPDATE … WHERE false — a re-hit on an open subject still writes nothing
  // and still counts 0, but unlike DO NOTHING it LOCKS the open row, so it WAITS for a
  // transaction holding that row (the PD-718 sweep, `queues/auto-close.ts`, holds it from its
  // measurement to its commit). If that transaction resolved the item, the insert retries and
  // the recurring condition gets a fresh open item instead of being swallowed by a closure
  // measured a moment before the condition came back. DO UPDATE refuses to touch one row twice
  // in a statement, so a call's duplicate subjects collapse first (the first wins, as DO
  // NOTHING kept it), and rows go in a stable order so two raisers lock alike.
  const result = await tx.query(
    `INSERT INTO review_queue_item
       (id, legal_entity_id, kind, subject_ref, evidence, person_id, site_id, department_id,
        import_batch_id, period, severity, due_at, escalates_to_role_id, blocks_close,
        queue_sla_rule_id)
     SELECT m.id, m.legal_entity_id, m.kind, m.subject_ref::jsonb, m.evidence::jsonb,
            m.person_id, m.site_id, m.department_id, m.import_batch_id, m.period, m.severity,
            CASE WHEN m.due_after_hours IS NULL THEN NULL
                 ELSE now() + make_interval(secs => m.due_after_hours * 3600) END,
            m.escalates_to_role_id, m.blocks_close, m.queue_sla_rule_id
       FROM (SELECT DISTINCT ON (r.legal_entity_id, r.kind, md5(r.subject_ref::text)) r.*
               FROM jsonb_to_recordset($1::jsonb) AS r(
                 id text, legal_entity_id text, kind text, subject_ref jsonb, evidence jsonb,
                 person_id text, site_id text, department_id text, import_batch_id text,
                 period text, severity text, due_after_hours numeric, escalates_to_role_id text,
                 blocks_close boolean, queue_sla_rule_id text, ord int)
              ORDER BY r.legal_entity_id, r.kind, md5(r.subject_ref::text), r.ord) AS m
      ORDER BY m.legal_entity_id, m.kind, md5(m.subject_ref::text)
     ON CONFLICT (legal_entity_id, kind, subject_key) WHERE status <> 'resolved'
     DO UPDATE SET updated_at = review_queue_item.updated_at WHERE false`,
    [JSON.stringify(payload)],
  )
  // Only these raisers supply current quantities; decisions and other snapshots keep their
  // existing semantics. Preserve the INSERT count and PD-719's lock-only conflict path.
  await refreshMeasuredQueueEvidence(tx, payload
    .filter((row) => QUANTITY_REFRESH_KINDS.has(row.kind))
    .map((row) => ({ legal_entity_id: row.legal_entity_id, kind: row.kind as MeasuredQueueKind,
      subject_ref: row.subject_ref, evidence: row.evidence })))
  return result.rowCount ?? 0
}
