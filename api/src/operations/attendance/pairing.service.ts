import type pg from 'pg'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { currentTx, inTransaction } from '../../platform/db/tx.js'
import { toBusinessDate } from '../../platform/time.js'
import { type CleaningActionWrite, writeCleaningActions } from './cleaning/cleaning-action.js'
import { resolveCleaningParameters, resolveQueueSlaFor } from './cleaning/parameters.js'
import { rosterShiftWindowsFor, rosterWindowEndFor } from './cleaning/roster-window.js'
import {
  raiseQueueItems,
  type QueueItemSla,
  type QueueItemWrite,
} from './cleaning/review-queue-writer.js'
import {
  runPairingMachine,
  type FormedShift,
  type RosterWindowLookup,
} from './cleaning/state-machine.js'
import { loadBatchStreams, type StreamPunch } from './cleaning/streams.js'
import { fullyExemptPeople } from './facts/fixed-pay-exempt.js'
import { segmentOrigin } from './segments/origin.js'
import { resolvePairedUnpairedPunchItems } from './queues/paired-punch-queue-reconciliation.js'
import type { BatchStreamScope, PairingRule, PairingService, PairingSummary } from './index.js'

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when one is open (AD-7, `tx.ts`), the app pool otherwise — the
 *  same pattern `kernel/rules/resolver.ts` uses. Every helper below reads/writes through
 *  this rather than `appPool()` directly, so the whole of `pair()` (wrapped in
 *  `inTransaction` below) commits or rolls back as one unit instead of leaving punch_pair
 *  rows committed with no cleaning_action/review_queue_item naming them. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

type BatchIdentity = { legalEntityId: string; siteId: string | null }

async function batchIdentity(batchId: string): Promise<BatchIdentity> {
  const { rows } = await queryable().query<{ legal_entity_id: string; site_id: string | null }>(
    'SELECT legal_entity_id, site_id FROM import_batch WHERE id = $1',
    [batchId],
  )
  const row = rows[0]
  if (!row) throw new Error(`PairingService.pair: no import_batch found for id ${batchId}`)
  return { legalEntityId: row.legal_entity_id, siteId: row.site_id }
}

/**
 * Punches already claimed by a `punch_pair` this method itself did NOT author — T05's
 * importer forms the same-day `filo_row` pair at ingest (R-C), T06 forms `filo_night_repair`
 * pairs, and a supervisor's `manual`/`manual_pair` repair (`punches.service.ts`) forms its
 * own. Re-pairing any of those events is a 23505 on `punch_pair_one_per_in_event` /
 * `punch_pair_one_per_out_event`, not a silent double count, so `pair()` must skip them
 * entirely — they never enter the machine.
 *
 * `pairing_method = 'state_machine'` AND `'roster_window'` rows — this method's OWN prior
 * output, machine-formed and roster-assisted alike — are DELIBERATELY NOT excluded here
 * (PD-168's idempotency requirement): given the SAME input, the machine re-forms the same
 * shifts on every call, and the `INSERT … ON CONFLICT (in_event_id) … DO UPDATE` below
 * reconciles the re-formed shift onto the row that already claims that in-event rather than
 * raising a 23505. The claim ends there. PD-172 is explicit that `punch_pair` has no DELETE
 * grant and no status/reversal column, so a rerun whose INPUT moved — a cleaning-parameter
 * change, a roster change that flips a rescue — can re-form rows it re-forms, but cannot
 * retire a pair its predecessor wrote and nothing may claim that it can. Excluding own rows
 * instead — as an earlier version of this file did — would strip the very rows a same-input
 * rerun needs to see, run the machine over only the residue a first run correctly queued,
 * and fabricate NEW pairs out of a stray check-in and a later orphan check-out that were
 * never adjacent in the real stream.
 */
async function alreadyPairedPunchIds(batchId: string): Promise<Set<string>> {
  const { rows } = await queryable().query<{ id: string }>(
    `SELECT in_event_id AS id FROM punch_pair
      WHERE import_batch_id = $1 AND in_event_id IS NOT NULL
        AND pairing_method NOT IN ('state_machine', 'roster_window')
      UNION
     SELECT out_event_id AS id FROM punch_pair
      WHERE import_batch_id = $1 AND out_event_id IS NOT NULL
        AND pairing_method NOT IN ('state_machine', 'roster_window')`,
    [batchId],
  )
  return new Set(rows.map((row) => row.id))
}

function outDateOf(shift: FormedShift): string {
  return toBusinessDate(new Date(shift.outPunch.punchedAt))
}

/**
 * `PairingService.pair(batchId, rule)`.
 *
 * PD-168: `'oldest_plausible'` persists, idempotently — the machine re-runs over the FULL
 * kept stream (minus only the punches a DIFFERENT pairing method already claimed) on every
 * call, and `INSERT … ON CONFLICT (in_event_id) … DO UPDATE` on the one partial unique a
 * machine pair's own event ever touches reconciles the re-formed shift onto the existing
 * row rather than raising a 23505. Because the input is unchanged between two calls on the
 * same batch, the machine re-forms the IDENTICAL shifts and the reconcile is a no-op — a
 * true second call, not merely one that avoids crashing. `'naive'` COMPUTES and returns a
 * `PairingSummary` and writes nothing at all — no `punch_pair`, no `cleaning_action`, no
 * `review_queue_item`.
 *
 * This is the ONLY writer of `punch_pair` and of the `unpaired_punch` / `orphan_out` /
 * `over_20h_span` review-queue rows (PD-167). It also system-resolves an existing open
 * `unpaired_punch` item in the same transaction when a persisted pair claims that event.
 * It must run correctly on an UNCLEANED batch —
 * `loadBatchStreams(batchId)` returns every punch, and on a batch `CleaningEngine` never
 * touched every punch is `kept`, so the filter below passes everything through.
 *
 * On a CLEANED batch the machine sees the `discarded_noise` punches beside the kept ones
 * (never the `collapsed_duplicate` ones — a collapsed duplicate is a second recording of the
 * same act, while a noise pair may be a mis-stated exit the roster can still vouch for).
 * §2.6's `roster_window` rule (state-machine.ts) decides which of them close or open a
 * shift; the rest stay noise and never reach a pair, a queue item, or a summary count.
 *
 * The whole write half — the `punch_pair` upserts, the `cleaning_action` itemisation and the
 * `review_queue_item` raises — runs inside ONE transaction (AD-7): a failure part-way must
 * never leave money-bearing pairs committed with no row explaining the residue beside them.
 */
export class PgPairingService implements PairingService {
  async pair(batchId: string, rule: PairingRule, scope?: BatchStreamScope, runNo = 1): Promise<PairingSummary> {
    return inTransaction(async () => {
      const [identity, params, alreadyPaired] = await Promise.all([
        batchIdentity(batchId),
        resolveCleaningParameters(batchId),
        alreadyPairedPunchIds(batchId),
      ])
      const streams = await loadBatchStreams(batchId)

      // The machine's input: kept punches plus, on a cleaned batch, the discarded-noise ones
      // §2.6's roster disambiguation reads. On an uncleaned batch this filter is a no-op.
      const candidatesByStream = new Map<string, StreamPunch[]>()
      for (const [badge, stream] of streams) {
        // A scoped pass (`BatchStreamScope`) re-pairs only the named badges' streams; every
        // other stream's pairs, items and actions are left exactly as they are.
        if (scope && !scope.rawBadges.has(badge)) continue
        candidatesByStream.set(
          badge,
          stream.filter(
            (punch) => punch.cleaningState !== 'collapsed_duplicate' && !alreadyPaired.has(punch.id),
          ),
        )
      }

      // §2.6's roster, batch-loaded once (the machine is synchronous and pure). Only
      // `oldest_plausible` takes it (PD-168: `naive` is the computation-only one-slot
      // baseline). Loaded for EVERY such batch now, not only one holding a discarded punch:
      // the machine also reads it for the span ceiling (0745), so an approved 24-hour
      // coverage day is judged against its own 24-hour window. The rescue branch still runs
      // only on a discarded punch, so an uncleaned batch pairs exactly as before.
      let roster: RosterWindowLookup | undefined
      if (rule === 'oldest_plausible') {
        const personIds = new Set<string>()
        let fromDate: string | null = null
        let toDate: string | null = null
        for (const candidates of candidatesByStream.values()) {
          for (const punch of candidates) {
            if (punch.personId) personIds.add(punch.personId)
            const date = toBusinessDate(new Date(punch.punchedAt))
            if (fromDate === null || date < fromDate) fromDate = date
            if (toDate === null || date > toDate) toDate = date
          }
        }
        if (personIds.size > 0 && fromDate !== null && toDate !== null) {
          const windows = await rosterShiftWindowsFor([...personIds], fromDate, toDate)
          roster = (personId, entryDate) => windows.get(personId)?.get(entryDate) ?? null
        }
      }

      const allShifts: FormedShift[] = []
      const allOrphanOut: StreamPunch[] = []
      const allUnpaired: StreamPunch[] = []

      for (const candidates of candidatesByStream.values()) {
        const result = runPairingMachine(
          candidates,
          rule,
          params.pairingWindowHours,
          params.maxSpanHours,
          roster,
        )
        allShifts.push(...result.shifts)
        allOrphanOut.push(...result.orphanOut)
        // `overwrittenIn` is always empty under `oldest_plausible` (see state-machine.ts) —
        // folding it in here costs that branch nothing and gives `naive`'s summary the
        // residue PD-134 says it owns (10 end-of-stream + 80 overwritten = 90 on the July
        // corpus, not 10).
        //
        // KEPT residue only: a `discarded_noise` punch the machine readmitted and later
        // displaced is not §2.5's «orphan … review queue with aging» — cleaning already
        // disposed of it as noise with its own `noise_pair`/`discarded` row, and a second
        // `unpaired_punch` ticket would mis-state that verdict as «awaiting repair» (and
        // double-count it in this run's own residue counts). That is a statement about what
        // the punch IS, not about row cardinality: no-silent-cleaning's SQL requires an
        // explaining row for every punch that left `kept` and does not forbid additional
        // rows — the `roster_aware_pair`/`paired` itemisation above names these same events
        // again on purpose. On an uncleaned batch every punch is `kept` and this filter
        // changes nothing.
        allUnpaired.push(
          ...[...result.orphanIn, ...result.strayIn, ...result.overwrittenIn].filter(
            (punch) => punch.cleaningState === 'kept',
          ),
        )
      }

      const pairsCreated = allShifts.length
      const crossesMidnight = allShifts.filter((shift) => outDateOf(shift) !== shift.entryDate).length
      const over20hFlagged = allShifts.filter((shift) => shift.over20h).length

      if (rule !== 'oldest_plausible') {
        return {
          rule,
          pairs_created: pairsCreated,
          crosses_midnight: crossesMidnight,
          unpaired_punches_queued: allUnpaired.length,
          orphan_outs_queued: allOrphanOut.length,
          over_20h_spans_flagged: over20hFlagged,
        }
      }

      // `punch_pair_order` (0300:341) is `CHECK (out_at IS NULL OR out_at > in_at)` —
      // strictly greater. The corpus's one same-instant shift (id 32, 2026-07-21 17:15) is
      // one of `pairsCreated` above and can never be a persisted row; it is counted, never
      // inserted — but its two punches must not vanish with no trace (below).
      const persistable = allShifts.filter((shift) => shift.durationSeconds > 0)
      const zeroDuration = allShifts.filter((shift) => shift.durationSeconds === 0)

      const pairIdByShift = new Map<FormedShift, string>()
      for (const shift of persistable) {
        // §2.6 (PD-177): a pair the roster's expected window had to vouch for persists as
        // `roster_window`/`roster_assisted`; an ordinary machine pair stays
        // `state_machine`/`machine`. The DO UPDATE carries both columns so a same-input
        // rerun that re-forms this row refreshes them too — PD-172's boundary applies:
        // nothing here retires a pair a changed roster would no longer form.
        const pairingMethod = shift.rosterAssisted ? 'roster_window' : 'state_machine'
        const confidence = shift.rosterAssisted ? 'roster_assisted' : 'machine'
        const { rows } = await queryable().query<{ id: string }>(
          `INSERT INTO punch_pair
             (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id,
              out_event_punched_at, in_at, out_at, entry_date, duration_seconds,
              pairing_method, origin, confidence, person_id, import_batch_id)
           VALUES ($1, $2, $3, $4::timestamptz, $5, $6::timestamptz, $4::timestamptz,
                   $6::timestamptz, $7::date,
                   EXTRACT(EPOCH FROM ($6::timestamptz - $4::timestamptz))::int,
                   $10, $12, $11, $8, $9)
           ON CONFLICT (in_event_id) WHERE in_event_id IS NOT NULL DO UPDATE SET
             out_event_id = EXCLUDED.out_event_id,
             out_event_punched_at = EXCLUDED.out_event_punched_at,
             out_at = EXCLUDED.out_at,
             duration_seconds = EXCLUDED.duration_seconds,
             entry_date = EXCLUDED.entry_date,
             person_id = EXCLUDED.person_id,
             pairing_method = EXCLUDED.pairing_method,
             origin = EXCLUDED.origin,
             confidence = EXCLUDED.confidence
           RETURNING id`,
          [
            ulid(),
            identity.legalEntityId,
            shift.inPunch.id,
            shift.inPunch.punchedAt,
            shift.outPunch.id,
            shift.outPunch.punchedAt,
            shift.entryDate,
            shift.inPunch.personId,
            batchId,
            pairingMethod,
            confidence,
            // PD-673 R1 / WS-B: BOTH pairing methods here are machine decisions — the roster
            // rescue is a better guess, not a human vouching — so the origin is `device`
            // for either, and it is refreshed on the DO UPDATE so a same-input rerun cannot
            // leave a row whose origin disagrees with the method it now carries.
            segmentOrigin(pairingMethod, null),
          ],
        )
        const persistedId = rows[0]?.id
        if (persistedId) pairIdByShift.set(shift, persistedId)
      }

      await resolvePairedUnpairedPunchItems(
        queryable(),
        identity.legalEntityId,
        [...pairIdByShift].flatMap(([shift, punchPairId]) => [
          { punchEventId: shift.inPunch.id, punchPairId },
          { punchEventId: shift.outPunch.id, punchPairId },
        ]),
      )

      // ---- cleaning_action — this run's own itemisation (c6 calls pair() with no
      // ---- CleaningEngine in the test at all, so pair() owes this row on its own).
      // `writeCleaningActions` skips an insert when an identical (batch, run, rule, action)
      // row already exists, which is what keeps this from double-itemising the SAME residue
      // when `clean()` ran first (`pairing-rate.spec.ts`'s clean()-then-pair() composition)
      // and what makes a second `pair()` call not re-duplicate its own prior row either. ----
      const actions: CleaningActionWrite[] = []
      // §2.5's own table row: roster-aware pairing is itemised as `roster_aware_pair` /
      // `paired`, naming the exact two events of every pair the roster's expected window
      // vouched for. This is NOT interchangeable with the `noise_pair`/`discarded` row
      // `clean()` wrote for the same events: that row records the generic 5-minute
      // cleaning verdict; this one records the roster-aware override that paired them
      // anyway (spec.md §2.5 keeps both — «never dropped» is about an explaining row, and
      // a second row naming the override is exactly that). One row per run, so a rerun is
      // a no-op under the writer's existing (batch, run, rule, action) skip.
      const rosterAssistedIds = persistable
        .filter((shift) => shift.rosterAssisted)
        .flatMap((shift) => [shift.inPunch.id, shift.outPunch.id])
      if (rosterAssistedIds.length > 0) {
        actions.push({
          batchId,
          legalEntityId: identity.legalEntityId,
          runNo,
          rule: 'roster_aware_pair',
          action: 'paired',
          parameterValue: null,
          ruleId: params.ruleId,
          punchEventIds: [...new Set(rosterAssistedIds)],
        })
      }
      const orphanActionIds = [...allUnpaired, ...allOrphanOut].map((punch) => punch.id)
      if (orphanActionIds.length > 0) {
        actions.push({
          batchId,
          legalEntityId: identity.legalEntityId,
          runNo,
          rule: 'orphan',
          action: 'queued',
          parameterValue: `${params.pairingWindowHours} hours`,
          ruleId: params.ruleId,
          punchEventIds: [...new Set(orphanActionIds)],
        })
      }
      const over20hActionIds = persistable
        .filter((shift) => shift.over20h)
        .flatMap((shift) => [shift.inPunch.id, shift.outPunch.id])
      if (over20hActionIds.length > 0) {
        actions.push({
          batchId,
          legalEntityId: identity.legalEntityId,
          runNo,
          rule: 'over_20h_span',
          action: 'flagged',
          parameterValue: `${params.maxSpanHours} hours`,
          ruleId: params.ruleId,
          punchEventIds: [...new Set(over20hActionIds)],
        })
      }
      // The one shift `punch_pair_order` refuses to hold (duration 0): never dropped
      // silently (spec.md §2.5) — it is a same-instant in/out, the same shape §2.5's
      // noise-pair rule discards on a CLEANED batch; on the uncleaned path this method must
      // also support (c3, c5), it is the only station that ever sees it, so it is the one
      // that must name it.
      const zeroDurationIds = zeroDuration.flatMap((shift) => [shift.inPunch.id, shift.outPunch.id])
      if (zeroDurationIds.length > 0) {
        actions.push({
          batchId,
          legalEntityId: identity.legalEntityId,
          runNo,
          rule: 'noise_pair',
          action: 'discarded',
          parameterValue: '0 seconds',
          ruleId: params.ruleId,
          punchEventIds: [...new Set(zeroDurationIds)],
        })
      }
      await writeCleaningActions(queryable(), actions)

      // ---- review_queue_item — the residue, with the roster's suggested out-time on the
      // ---- unpaired_punch evidence (c6) ----
      const slaByKind = new Map<string, QueueItemSla>()
      for (const kind of ['unpaired_punch', 'orphan_out', 'over_20h_span'] as const) {
        const resolved = await resolveQueueSlaFor(batchId, kind)
        slaByKind.set(kind, {
          dueAfterHours: resolved?.sla.due_after_hours ?? null,
          escalatesToRoleId: resolved ? await roleIdForCode(resolved.sla.escalates_to_role) : null,
          blocksClose: resolved?.sla.blocks_close ?? false,
          queueSlaRuleId: resolved?.ruleId ?? null,
        })
      }
      const slaFor = (kind: string): QueueItemSla =>
        slaByKind.get(kind) ?? {
          dueAfterHours: null,
          escalatesToRoleId: null,
          blocksClose: false,
          queueSlaRuleId: null,
        }

      const items: Array<QueueItemWrite<'unpaired_punch' | 'orphan_out' | 'over_20h_span'>> = []

      // PD-673 R9 / §12.1 — pairing has no contract, so it skips the punch-keyed items only
      // when EVERY live contract of the person on the punch date passes `isFixedPayExempt`.
      // A punch with no resolved person cannot be exempted, so it is raised. One batched
      // lookup for the whole import: a device file carries thousands of punches from a few
      // hundred people, and the answer is a per-person-date property, not a per-punch one.
      const exemptPeople = await fullyExemptPeople(
        [
          ...allUnpaired.map((punch) => ({
            personId: punch.personId,
            date: toBusinessDate(new Date(punch.punchedAt)),
          })),
          ...allOrphanOut.map((punch) => ({
            personId: punch.personId,
            date: toBusinessDate(new Date(punch.punchedAt)),
          })),
          ...persistable
            .filter((shift) => shift.over20h)
            .map((shift) => ({ personId: shift.inPunch.personId, date: shift.entryDate })),
        ].filter((entry): entry is { personId: string; date: string } => entry.personId !== null),
      )
      const exemptPunch = (personId: string | null, date: string): boolean =>
        personId !== null && exemptPeople.get(`${personId}|${date}`) === true

      for (const punch of allUnpaired) {
        const entryDate = toBusinessDate(new Date(punch.punchedAt))
        if (exemptPunch(punch.personId, entryDate)) continue
        const window = punch.personId ? await rosterWindowEndFor(punch.personId, entryDate) : null
        items.push({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: punch.id },
          evidence: {
            suggested_out: window?.windowEnd ?? null,
            suggested_out_crosses_midnight: window?.crossesMidnight ?? null,
          },
          personId: punch.personId,
          siteId: identity.siteId,
          importBatchId: batchId,
          period: entryDate.slice(0, 7),
          legalEntityId: identity.legalEntityId,
        })
      }
      for (const punch of allOrphanOut) {
        const entryDate = toBusinessDate(new Date(punch.punchedAt))
        if (exemptPunch(punch.personId, entryDate)) continue
        items.push({
          kind: 'orphan_out',
          subjectRef: { punch_event_id: punch.id },
          evidence: {},
          personId: punch.personId,
          siteId: identity.siteId,
          importBatchId: batchId,
          period: entryDate.slice(0, 7),
          legalEntityId: identity.legalEntityId,
        })
      }
      for (const shift of persistable) {
        if (!shift.over20h) continue
        const pairId = pairIdByShift.get(shift)
        if (!pairId) continue
        if (exemptPunch(shift.inPunch.personId, shift.entryDate)) continue
        items.push({
          kind: 'over_20h_span',
          subjectRef: { punch_pair_id: pairId },
          evidence: { duration_seconds: shift.durationSeconds },
          personId: shift.inPunch.personId,
          siteId: identity.siteId,
          importBatchId: batchId,
          period: shift.entryDate.slice(0, 7),
          legalEntityId: identity.legalEntityId,
        })
      }

      await raiseQueueItems(queryable(), items, slaFor)

      // `CleaningSummary.pairs_created`/`filo_night_repairs` share their name with these
      // fields on purpose (PD-167 note 6) — they are the SAME batch-cumulative facts.
      // `clean()` (if it ran first) persisted `pairs_created: 0` because it never writes a
      // `punch_pair`; merge this run's real counts on top rather than leave the operator
      // reading `GET /imports/{id}/cleaning-report` a report that says 0 pairs forever on a
      // batch that has hundreds. A SCOPED pass saw only some streams, so its counts are not
      // the batch's and are never merged: re-resolving a badge changes a pair's person, not
      // the number of pairs, except where a roster-assisted rescue newly forms one (PD-172),
      // which the next whole-batch pass reports.
      if (scope) {
        return {
          rule,
          pairs_created: pairsCreated,
          crosses_midnight: crossesMidnight,
          unpaired_punches_queued: allUnpaired.length,
          orphan_outs_queued: allOrphanOut.length,
          over_20h_spans_flagged: over20hFlagged,
        }
      }
      await queryable().query('UPDATE import_batch SET cleaning_report = cleaning_report || $2::jsonb WHERE id = $1', [
        batchId,
        JSON.stringify({
          pairs_created: pairsCreated,
          unpaired_punches_queued: allUnpaired.length,
          orphan_outs_queued: allOrphanOut.length,
          over_20h_spans_flagged: over20hFlagged,
        }),
      ])

      return {
        rule,
        pairs_created: pairsCreated,
        crosses_midnight: crossesMidnight,
        unpaired_punches_queued: allUnpaired.length,
        orphan_outs_queued: allOrphanOut.length,
        over_20h_spans_flagged: over20hFlagged,
      }
    })
  }
}

async function roleIdForCode(code: string): Promise<string | null> {
  const { rows } = await queryable().query<{ id: string }>('SELECT id FROM role WHERE code = $1', [code])
  return rows[0]?.id ?? null
}
