import type { CleaningActionKind, CleaningRule } from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { Tx } from '../../../platform/db/tx.js'

type Queryable = Pick<Tx, 'query'>

/** The ONLY writer of `cleaning_action` (0300:249-273) — every rule's own row, naming the
 *  rule, the parameter it used, and the punches it touched. */
export type CleaningActionWrite = {
  batchId: string
  runNo: number
  rule: CleaningRule
  action: CleaningActionKind
  /** NEVER null for `same_state_duplicate` / `noise_pair` — `no-silent-cleaning.spec.ts`
   *  asserts that directly. The value that actually moved the punch, not a literal. */
  parameterValue: string | null
  ruleId: string | null
  punchEventIds: readonly string[]
  detail?: Record<string, unknown>
  /** CONVENTIONS §3 — the batch's own `legal_entity_id`, never the column default. Every
   *  caller already holds this (it is on the `import_batch` row the caller read to get here)
   *  and must pass it explicitly rather than let a second entity's rows land in the default
   *  one's queue. */
  legalEntityId: string
}

/**
 * Skip an insert when an identical `(import_batch_id, run_no, rule, action)` row already
 * exists — the mechanism that keeps `clean()` and `pair()` from double-itemising the SAME
 * residue when both run over one batch (0300's own comment on `run_no` names the failure:
 * "the itemised report doubles"), and that makes a second call of either service a no-op
 * rather than a second row. Both stations may independently be the FIRST to write a given
 * `(rule, action)` pair for a run — `c1` proves `clean()` alone does for `orphan`/`queued`,
 * `c6` proves `pair()` alone does — so ownership is decided by whoever gets there first for
 * that run, not by a fixed station.
 */
async function actionAlreadyWritten(
  tx: Queryable,
  batchId: string,
  runNo: number,
  rule: CleaningRule,
  action: CleaningActionKind,
): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT 1 FROM cleaning_action
      WHERE import_batch_id = $1 AND run_no = $2 AND rule = $3 AND action = $4
      LIMIT 1`,
    [batchId, runNo, rule, action],
  )
  return rows.length > 0
}

export async function writeCleaningActions(
  tx: Queryable,
  actions: readonly CleaningActionWrite[],
): Promise<void> {
  for (const action of actions) {
    if (action.punchEventIds.length === 0) continue
    if (await actionAlreadyWritten(tx, action.batchId, action.runNo, action.rule, action.action)) {
      continue
    }
    await tx.query(
      `INSERT INTO cleaning_action
         (id, legal_entity_id, import_batch_id, run_no, rule, action, parameter_value, rule_id,
          punch_event_ids, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10::jsonb)`,
      [
        ulid(),
        action.legalEntityId,
        action.batchId,
        action.runNo,
        action.rule,
        action.action,
        action.parameterValue,
        action.ruleId,
        [...action.punchEventIds],
        JSON.stringify(action.detail ?? {}),
      ],
    )
  }
}
