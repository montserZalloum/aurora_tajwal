import type { DayFactsPreviewer } from '../../../kernel/rules/index.js'
import { dayFactsPreviewRegistry } from '../../../kernel/rules/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { attendanceDayFacts } from './day-facts.js'

/**
 * RE-008 / PD-568/569 (27 Sep 2026 follow-up) — registers this module's `DayFactsPreviewer`
 * on the kernel's third money/facts seam, the `dryRunEvaluatorRegistry`/
 * `payrollPreviewRegistry` pattern applied a third time. `preview()` builds a synthetic
 * `ScopeContext` scoped to the caller's legal entity (the SAME shape
 * `classification.module.ts`'s `ruleSetActivationHooks` consumer builds for its own hook —
 * no request principal exists to inherit here either) and calls `attendanceDayFacts()`
 * unmodified: since `day-facts.ts`'s own reads now go through `currentTx() ?? appPool()`,
 * calling this from inside the dry-run preview's own transaction reads that transaction's
 * own uncommitted state.
 */
export function createDayFactsPreviewer(): DayFactsPreviewer {
  return {
    async preview({ employmentContractIds, from, to, asOf, legalEntityId, by, realm }) {
      const ctx: ScopeContext = {
        principal: { userAccountId: by, realm, roles: [], permissions: [], legalEntityId },
        scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
        asOf,
      }
      return attendanceDayFacts(ctx, { employmentContractIds, from, to })
    },
  }
}

/**
 * Called from `AttendanceGridModule`'s constructor at boot, the SAME pattern
 * `registerPayrollPreviewer`/`registerPayrollDryRunEvaluator` follow.
 */
export function registerDayFactsPreviewer(): void {
  dayFactsPreviewRegistry.register('attendance', createDayFactsPreviewer)
}
