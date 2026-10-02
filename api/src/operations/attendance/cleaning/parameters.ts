import {
  NoRuleResolves,
  gracePolicyParameters,
  queueSlaParameters,
  resolveQueueSla,
  type QueueKind,
  type ResolvedQueueSla,
} from '@tajwal/contracts'
import type pg from 'pg'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when one is open, the app pool otherwise. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/**
 * §2.5/§2.6's windows, resolved through the rules engine with the template's own defaults as
 * the mandatory fallback: `c3`, `c5` and `c6`'s heavy `it()`s never call
 * `seedAttendanceRuleLayer()`, so `Resolver.resolve('grace_policy', …)` raises `NoRuleResolves`
 * there, and an uncaught throw would turn three reds into the wrong red forever. `c1` and
 * `no-silent-cleaning` DO seed the layer and must read the SAME defaults back out of it.
 */
export type CleaningParameters = {
  duplicateWindowMinutes: number
  noisePairMinutes: number
  maxSpanHours: number
  pairingWindowHours: number
  /**
   * PD-673 §16's shift-grouping tolerances, handed straight to the one grouping function.
   * They live on this type rather than being re-resolved by the machine so a pairing run
   * reads ONE rule set per batch — the same resolution that gave the windows the pairing
   * window, so the segment's day and its span ceiling can never come from two different
   * rule sets.
   */
  shiftGroupingToleranceHours: number
  splitBreakMaxHours: number
  /** Null when the PRD default was used — `CleaningActionRow.rule_id`'s own doc. */
  ruleId: string | null
}

/** The batch's own entity CODE and its (nullable) `site_id` — the only two targeting facts a
 *  BATCH carries; there is no single contract/department/job-title at this grain. */
async function batchTargetingFacts(batchId: string): Promise<{ legalEntityCode: string; siteId: string | null }> {
  const { rows } = await queryable().query<{ code: string; site_id: string | null }>(
    `SELECT le.code, ib.site_id
       FROM import_batch ib
       JOIN legal_entity le ON le.id = ib.legal_entity_id
      WHERE ib.id = $1`,
    [batchId],
  )
  const row = rows[0]
  if (row === undefined) {
    throw new Error(`resolveCleaningParameters: no import_batch found for id ${batchId}`)
  }
  return { legalEntityCode: row.code, siteId: row.site_id }
}

/** The template's own defaults, as the `NoRuleResolves` branch and a disabled rule both
 *  reduce to (PD-234/F9's twin — a disabled rule is a rule that did not resolve). */
function defaultCleaningParameters(): CleaningParameters {
  const defaults = gracePolicyParameters.parse({})
  return {
    duplicateWindowMinutes: defaults.duplicate_window_minutes,
    noisePairMinutes: defaults.noise_pair_minutes,
    maxSpanHours: defaults.max_span_hours,
    pairingWindowHours: defaults.pairing_window_hours,
    shiftGroupingToleranceHours: defaults.shift_grouping_tolerance,
    splitBreakMaxHours: defaults.split_break_max,
    ruleId: null,
  }
}

export async function resolveCleaningParameters(batchId: string): Promise<CleaningParameters> {
  const { legalEntityCode, siteId } = await batchTargetingFacts(batchId)
  const on = today()
  try {
    const resolution = await createResolver().resolve(
      'grace_policy',
      // PD-238/F8: `site` is the one contract-grain fact a BATCH actually carries
      // (`import_batch.site_id`, nullable). No department/job_title/grade/contract_type
      // exists at batch grain, so this subject stays narrower than a record's — never
      // widened with a guessed value. `tags: []` is a known narrowing (`overtime-coverage-
      // reader.ts:83-85`'s own comment), not an oversight.
      { legal_entity: legalEntityCode, site: siteId ?? undefined, tags: [], date: on },
      on,
    )
    // PD-234/F9's twin: common.ts:22-23 — "every template can be switched off without
    // deleting the rule that carries it" — and the resolver's own candidate loader never
    // reads `parameters->>'enabled'`. A disabled grace_policy resolves to the same
    // defaults a rule that never resolved would.
    if (resolution.parameters.enabled === false) return defaultCleaningParameters()
    const parsed = gracePolicyParameters.parse(resolution.parameters)
    return {
      duplicateWindowMinutes: parsed.duplicate_window_minutes,
      noisePairMinutes: parsed.noise_pair_minutes,
      maxSpanHours: parsed.max_span_hours,
      pairingWindowHours: parsed.pairing_window_hours,
      shiftGroupingToleranceHours: parsed.shift_grouping_tolerance,
      splitBreakMaxHours: parsed.split_break_max,
      ruleId: resolution.rule.id,
    }
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error
    return defaultCleaningParameters()
  }
}

/**
 * `queue_sla`'s per-kind answer for one legal entity, or `null` when no rule set is active —
 * the caller (the review-queue writer) leaves `due_at`/`escalates_to_role_id`/
 * `queue_sla_rule_id`/`blocks_close` at NULL/false in that case, which is what lets `c6`'s
 * two witnesses compare equal without ever seeding a rule layer.
 *
 * IT RETURNS THE RULE ID BESIDE THE PARAMETERS (P3-FIX-05), exactly as its sibling
 * `resolveCleaningParameters` already does at `:68`. `review_queue_item.queue_sla_rule_id`
 * is «the «لماذا هذا الرقم» handle: an SLA the user disagrees with must lead to the rule
 * that set it» (`queue.ts`) and `0302:10-12` says it is resolved AT DETECTION — but the
 * only production writer could not fill it, because this function threw the id away. The
 * seed writes it (`api/db/seed/p3/queue.ts`) and so does the test fixture
 * (`resolveQueueSlaForFixture`, `p3/attendance-records.ts:1057`), so the runtime was the
 * one path in the tree that did not.
 */
export async function resolveQueueSlaFor(
  batchId: string,
  kind: QueueKind,
): Promise<{ sla: ResolvedQueueSla; ruleId: string } | null> {
  const { legalEntityCode, siteId } = await batchTargetingFacts(batchId)
  return resolveQueueSlaForEntity(legalEntityCode, kind, siteId ?? undefined)
}

/**
 * The same answer for a legal entity that has no `import_batch` behind it.
 *
 * `resolveQueueSlaFor` above takes a batch id because every phase-3 detector that existed
 * when it was written ran inside an import. The sync surface's detectors do not — a
 * `sync_conflict` is raised by an offline replay whose only entity handle is
 * `sync_device_client.legal_entity_id` (`0305:108`) — and a second resolver would be a
 * second place for §3's per-kind fallback to be lost.
 *
 * `site` is OPTIONAL (PD-238/F8): the batch-backed caller above has one, the entity-only
 * callers (`queue.service.ts`, `records-support.ts`) do not, and widening the parameter
 * list rather than the required shape keeps every existing call site compiling unchanged.
 */
export async function resolveQueueSlaForEntity(
  legalEntityCode: string,
  kind: QueueKind,
  site?: string,
): Promise<{ sla: ResolvedQueueSla; ruleId: string } | null> {
  const on = today()
  try {
    const resolution = await createResolver().resolve(
      'queue_sla',
      { legal_entity: legalEntityCode, site, tags: [], date: on },
      on,
    )
    const parsed = queueSlaParameters.parse(resolution.parameters)
    return { sla: resolveQueueSla(parsed, kind), ruleId: resolution.rule.id }
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error
    return null
  }
}
