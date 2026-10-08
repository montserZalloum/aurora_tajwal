import type pg from 'pg'
import { createAuditWriter } from '../../../kernel/audit/index.js'

type Queryable = Pick<pg.Pool, 'query'>

/**
 * THE subject of an `attribution_ambiguous` item (aliased `q`): a live, unattributed punch pair
 * on its person-day. Used under `NOT EXISTS` by the closer below and by the hourly re-check
 * (`rechecks/attribution-ambiguous.ts`), so the two cannot drift about what «settled» means.
 */
export const UNATTRIBUTED_PAIR_ON_ITEM_DAY_SQL = `
          SELECT 1 FROM punch_pair pp
           WHERE pp.legal_entity_id = q.legal_entity_id
             AND pp.person_id = q.subject_ref ->> 'person_id'
             AND pp.entry_date = (q.subject_ref ->> 'entry_date')::date
             AND pp.employment_contract_id IS NULL
             AND pp.superseded_by_pair_id IS NULL
        `

/**
 * A committed attribution is the system fact that settles an `attribution_ambiguous` item.
 *
 * `attribution_ambiguous` (FR-EMP-15 step 4, `attribution.service.ts`) is raised when none of
 * the first three steps answers: the person holds several live contracts and the pair cannot be
 * placed, so the FALLBACK IS OFFERED, NEVER APPLIED. Its subject is therefore not «a person-day»
 * but «the UNATTRIBUTED punch pair(s) on that person-day» — the decision a human has to make is
 * which contract an evidence row belongs to. That is exactly the promise `queue.service.ts`'s
 * `assignAttributionContracts` writes on the item's behalf, and it is why that resolution is the
 * kind's ONLY admissible one (`RESOLUTION_KINDS_BY_QUEUE_KIND`).
 *
 * So the subject can go away without the item being resolved. The pair gets a contract from a
 * LATER run of the same chain — a roster rule, a work code or a contract amendment lands, and the
 * retry answers at step 1, 2 or 3 — or from a re-attribution, an import rerun or a merge
 * (`record-upsert.ts` is the one point they all reach, so it is also the one point they all
 * settle the item from). The queue item then describes a decision nobody can still make: its
 * own only resolution refuses with «there is no current unattributed punch pair left on this
 * person-day, so no resolution was recorded» and a 409, which is TRUE. An operator is left with
 * a ticket that can never be closed.
 *
 * That is a leak, and money-bearing after the cut-over: under PD-673 R10 the second contract of
 * the person-day has no record, so its day reads `pending` on the strength of the open item, a
 * `pending` day with no record is an `unassessed_day` gap, and the gap refuses the whole payroll
 * or billing run for a day that is already decided. The other contract's payment run can never
 * start. So the item is closed HERE, at the moment the ambiguity is actually settled, as one
 * audited system act — the same shape and the same precedent as
 * `resolvePairedUnpairedPunchItems` (a committed pair closes its `unpaired_punch` item).
 *
 * CLOSING IS CONDITIONAL ON THE SUBJECT BEING GONE, never on «we are here anyway». A person-day
 * with any pair still waiting for a contract keeps its item open and keeps holding the day: the
 * remaining pair is exactly what the human is being asked about, and resolving the item would
 * bury a live question. `superseded_by_pair_id IS NULL` is part of the predicate for the reason
 * `assignAttributionContracts` carries it: a superseded pair is evidence of what happened
 * (PD-673 R2), not a decision still waiting to be made. The predicate is character-for-character
 * the one the refusal uses, so the writer and the reader cannot drift apart about what «the
 * subject still exists» means — the reader half is `loadHoldingItems` in `facts/day-facts.ts`.
 *
 * Only an `open` item is touched: `deferred` and `escalated` are a human having already ruled on
 * the timing, and a resolved item is an immutable human decision.
 */
export async function resolveSettledAttributionAmbiguousItems(
  tx: Queryable,
  legalEntityId: string,
  personDay: { personId: string; entryDate: string },
): Promise<string[]> {
  // ONE snapshot for both statements, and the NOT EXISTS re-checked by the UPDATE itself so a
  // pair that arrived between the SELECT and the UPDATE keeps its item open.
  const { rows: beforeRows } = await tx.query<{
    id: string
    before: Record<string, unknown>
  }>(
    `SELECT q.id, to_jsonb(q) AS before
       FROM review_queue_item q
      WHERE q.legal_entity_id = $1
        AND q.kind = 'attribution_ambiguous'
        AND q.status = 'open'
        AND q.subject_ref ->> 'person_id' = $2
        AND (q.subject_ref ->> 'entry_date')::date = $3::date
        AND NOT EXISTS (${UNATTRIBUTED_PAIR_ON_ITEM_DAY_SQL})
      ORDER BY q.detected_at, q.id
      FOR UPDATE OF q`,
    [legalEntityId, personDay.personId, personDay.entryDate],
  )
  if (beforeRows.length === 0) return []

  // `assigned_contract` is the kind's one admissible resolution, and it is the honest
  // description: the pair on this person-day now HAS a contract. `resolution_ref` records WHICH,
  // so the audit answers «who settled it and to what» without the row being re-opened.
  const { rows: afterRows } = await tx.query<{ id: string; after: Record<string, unknown> }>(
    `WITH settled AS (
       SELECT pp.employment_contract_id, count(*)::int AS pair_count
         FROM punch_pair pp
        WHERE pp.legal_entity_id = $1
          AND pp.person_id = $2
          AND pp.entry_date = $3::date
          AND pp.employment_contract_id IS NOT NULL
          AND pp.superseded_by_pair_id IS NULL
        GROUP BY pp.employment_contract_id
        ORDER BY pp.employment_contract_id
     )
     UPDATE review_queue_item q
        SET status = 'resolved',
            resolution_kind = 'assigned_contract',
            resolution_ref = jsonb_build_object(
              'settled_by_system', true,
              'attributed_contract_ids', (SELECT jsonb_agg(attributed_contract_id ORDER BY attributed_contract_id)
                                            FROM (SELECT employment_contract_id AS attributed_contract_id FROM settled) s),
              'attributed_pair_count', (SELECT COALESCE(sum(pair_count), 0) FROM settled)
            ),
            resolution_note = 'أُغلق تلقائياً: نُسبت بصمة هذا اليوم إلى عقدها، ولم يعد هناك ما يُقرَّر',
            resolved_by = 'system',
            resolved_at = now(),
            updated_at = now()
       FROM unnest($4::text[]) AS claim(id)
      WHERE q.id = claim.id
        AND q.status = 'open'
        AND NOT EXISTS (${UNATTRIBUTED_PAIR_ON_ITEM_DAY_SQL})
      RETURNING q.id, to_jsonb(q) AS after`,
    [
      legalEntityId,
      personDay.personId,
      personDay.entryDate,
      beforeRows.map((row) => row.id),
    ],
  )
  if (afterRows.length === 0) return []

  const beforeById = new Map(beforeRows.map((row) => [row.id, row.before]))
  await createAuditWriter().writeMany(
    afterRows.map((row) => ({
      actorId: 'system',
      legalEntityId,
      actorRole: '',
      realm: 'staff' as const,
      entityType: 'review_queue_item',
      entityId: row.id,
      action: 'update' as const,
      before: beforeById.get(row.id) ?? null,
      after: row.after,
      reason:
        'The punch pair this item asked about now carries a contract, so there is no attribution left to decide.',
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: null,
    })),
  )

  return afterRows.map((row) => row.id)
}
