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
  /** Null when the PRD default was used — `CleaningActionRow.rule_id`'s own doc. */
  ruleId: string | null
}

async function legalEntityCodeForBatch(batchId: string): Promise<string> {
  const { rows } = await queryable().query<{ code: string }>(
    `SELECT le.code
       FROM import_batch ib
       JOIN legal_entity le ON le.id = ib.legal_entity_id
      WHERE ib.id = $1`,
    [batchId],
  )
  const code = rows[0]?.code
  if (code === undefined) {
    throw new Error(`resolveCleaningParameters: no import_batch found for id ${batchId}`)
  }
  return code
}

export async function resolveCleaningParameters(batchId: string): Promise<CleaningParameters> {
  const legalEntity = await legalEntityCodeForBatch(batchId)
  const on = today()
  try {
    const resolution = await createResolver().resolve(
      'grace_policy',
      { legal_entity: legalEntity, tags: [], date: on },
      on,
    )
    const parsed = gracePolicyParameters.parse(resolution.parameters)
    return {
      duplicateWindowMinutes: parsed.duplicate_window_minutes,
      noisePairMinutes: parsed.noise_pair_minutes,
      maxSpanHours: parsed.max_span_hours,
      pairingWindowHours: parsed.pairing_window_hours,
      ruleId: resolution.rule.id,
    }
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error
    const defaults = gracePolicyParameters.parse({})
    return {
      duplicateWindowMinutes: defaults.duplicate_window_minutes,
      noisePairMinutes: defaults.noise_pair_minutes,
      maxSpanHours: defaults.max_span_hours,
      pairingWindowHours: defaults.pairing_window_hours,
      ruleId: null,
    }
  }
}

/**
 * `queue_sla`'s per-kind answer for one batch's legal entity, or `null` when no rule set is
 * active — the caller (the review-queue writer) leaves `due_at`/`escalates_to_role_id`/
 * `blocks_close` at NULL/false in that case, which is what lets `c6`'s two witnesses compare
 * equal without ever seeding a rule layer.
 */
export async function resolveQueueSlaFor(
  batchId: string,
  kind: QueueKind,
): Promise<ResolvedQueueSla | null> {
  const legalEntity = await legalEntityCodeForBatch(batchId)
  const on = today()
  try {
    const resolution = await createResolver().resolve(
      'queue_sla',
      { legal_entity: legalEntity, tags: [], date: on },
      on,
    )
    const parsed = queueSlaParameters.parse(resolution.parameters)
    return resolveQueueSla(parsed, kind)
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error
    return null
  }
}
