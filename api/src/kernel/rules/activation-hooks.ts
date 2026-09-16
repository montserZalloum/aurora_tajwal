import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/**
 * P4-FIX-12b — the rule-set activation hook point (spec §2.9, gate §3 item 8).
 *
 * `spec.md` §2.9 makes rule-set activation a classification trigger: «a whole-population
 * run so the next payroll finds nothing stale — reported, not silent», with
 * `trigger_kind = 'rule_activation'`; migration 0402 documents `scope_kind =
 * 'legal_entity'` as «a rule_activation whole-population run». `activate()` is the writer
 * that must invoke the runner, but it lives in `kernel/rules` — and the kernel must never
 * import `operations/*` (CONVENTIONS §1's direction law; `operations/classification`
 * already imports this kernel). So the kernel DECLARES the hook point and the
 * classification module REGISTERS the one consumer at boot, exactly the P4-FIX-12a shape
 * (`operations/attendance/records/write-hooks.ts` → `classification.module.ts`, PD-335).
 *
 * THE EVENT CARRIES THE ACTIVATION'S OWN TRANSACTION. A hook runs ON `event.tx` — the
 * same connection `inTransaction` will join — so the supersede, the activation, every
 * `classification_run` the hook opens and the `activate` audit event commit together or
 * not at all (spec §2.9's payroll rule, INV-2's shape). The hook opens no transaction of
 * its own and never re-reads the entity from a request: the writer already resolved it.
 *
 * THE RESULT IS THE RUN IDS. Each consumer returns the ids of the `classification_run`
 * rows it opened; `activate()` flattens them into the audit event's
 * `after.classification_run_ids`, which is how a whole-population run is REPORTED rather
 * than silent. A process where no consumer is registered (a spec that activates without
 * ever booting the classification module) runs no hooks and records an empty list — the
 * honest answer for a process that has no classification module.
 */

/** What an activation publishes to its consumers, inside the activation's transaction. */
export type RuleSetActivationEvent = {
  /** The activation's own transaction — a consumer joins it, never opens one. */
  tx: Tx
  legalEntityId: string
  ruleSetId: string
  ruleSetKind: string
  effectiveFrom: string
  activatedBy: string
  realm: 'staff' | 'external' | null
}

/** Each consumer's result: the ids of the runs it opened, in the order it opened them. */
export const ruleSetActivationHooks = createHookRegistry<
  RuleSetActivationEvent,
  readonly string[]
>('rule_set_activation')
