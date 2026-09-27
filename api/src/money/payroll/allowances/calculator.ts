import { Decimal } from 'decimal.js'
import {
  Dec,
  allowanceProrationParameters,
} from '@tajwal/contracts'
import { contractSubject } from '../../../kernel/identity/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { AllowanceCalculator, EvaluatedLine } from '../index.js'
import { countPatternAndWorked, loadContract, periodBounds, queryable } from './support.js'

/**
 * P5-T09 — the allowance calculator (spec §2.8, PRD §5.5.5, FR-PAY-1, BR-11).
 *
 * WHAT IT PRICES. One `contract_allowance` row (0513, PD-371) per (contract, type)
 * window, by its `scope`:
 *
 *   general  amount × (days with a positive worked figure ÷ the contract's pattern work
 *                     days) — DD-14's shipped pair (denominator `pattern_days`, numerator
 *                     `worked_days`), `unconfirmed`, the corpus cell tagged `xfail`.
 *   personal amount — never prorated (PRD §5.5.5: «personal_allowance = amount»). The
 *            line's `quantity` is NULL: a flat grant carries no ratio, and the personal
 *            gate spec pins that (personal-allowance-never-prorated.spec.ts:89).
 *   purpose  amount — §2.8 «per definition». This phase treats a purpose-named allowance
 *            exactly as a personal one (a flat amount); the definition-driven proration
 *            is configuration the corpus does not evidence yet.
 *   bonus    amount — a reasoned grant; 0513's `contract_allowance_bonus_is_reasoned`
 *            makes the row's `reason_code_id` mandatory.
 *
 * THE RATIO (spec §2.8, DD-14). `rounding_dp` (2) is applied to the line's QUANTITY ratio
 * through truncation (`ROUND_DOWN`), never `round` and never the money function. The
 * MONEY is `amount × ratio` at full precision — the spec's own 150 × 25/26 = 144.2307
 * proves the ratio is NOT cut before multiplying; T06's line builder cuts the amount
 * once at 4 dp (INV-6's first site). No truncation call lives in this file (INV-6).
 *
 * DD-10 CAP. The general ratio is capped at the resolved `cap_percent` (100 %); an amount
 * above the cap needs a reasoned override, which is T16's path and not this calculator's.
 * A capped ratio is applied; `EvaluatedLine` carries no trace field, so — unlike the
 * §2.8 sketch — there is nowhere on the returned line to report `capped: true`. Recorded
 * as an open point in the handoff.
 *
 * DD-4. Allowances are NOT in the OT base. This calculator returns allowance/bonus lines
 * only and never reads or touches a premium line.
 *
 * RESOLUTION. `allowance_proration` is resolved against the contract's subject. When T05's
 * run is in play it owns a rule-set snapshot (`createSnapshotResolver`, PD-377) and the
 * run should hand this calculator the winner; the fixed `AllowanceCalculator` signature
 * carries no resolver, so until that seam is added the ACTIVE system set is resolved here
 * (`createResolver()`), exactly as a run without a snapshot would.
 */
export function createAllowanceCalculator(): AllowanceCalculator {
  return {
    async compute(
      input: {
        employmentContractId: string
        personId: string
        periodRef: string
        resolved?: { ruleId: string; parameters: Record<string, unknown> }
      },
      _ctx: WriteContext,
    ): Promise<EvaluatedLine[]> {
      const q = queryable()
      const contract = await loadContract(q, input.employmentContractId)
      if (!contract) {
        throw new Error(
          `allowance calculator: employment_contract ${input.employmentContractId} does not exist`,
        )
      }

      const { from, to } = periodBounds(input.periodRef)
      // The shared runtime builder (`kernel/identity`'s `contractSubject`): client,
      // commercial contract and tags included, as the completeness check projects them.
      const subject = await contractSubject(q, { employmentContractId: input.employmentContractId, date: to })
      if (!subject) {
        throw new Error(`allowance calculator: no targeting subject for ${input.employmentContractId}`)
      }
      // PD-377: the run resolves through its snapshot and hands the winner in; the unit
      // form (the calculator specs, the P-7 preview) resolves against the active set.
      const resolution = input.resolved
        ? { rule: { id: input.resolved.ruleId }, parameters: input.resolved.parameters }
        : await createResolver().resolve('allowance_proration', subject, to)
      const parameters = allowanceProrationParameters.parse(resolution.parameters)
      if (parameters.enabled === false) return []

      const capRatio = new Dec(parameters.cap_percent).div(100)
      const { rows } = await q.query<{
        id: string
        scope: 'general' | 'personal' | 'purpose' | 'bonus'
        amount: string
        window_from: string
        window_to: string
      }>(
        `SELECT id, scope, amount::text AS amount,
                GREATEST(valid_from, $2::date)::text AS window_from,
                LEAST(COALESCE(valid_to - 1, $3::date), $3::date)::text AS window_to
           FROM contract_allowance
          WHERE employment_contract_id = $1
            AND valid_from <= $3::date
            AND (valid_to IS NULL OR valid_to > $2::date)
          ORDER BY valid_from, id`,
        [contract.id, from, to],
      )

      const lines: EvaluatedLine[] = []
      for (const row of rows) {
        const amount = new Dec(row.amount)
        if (row.scope === 'general') {
          const { patternDays, workedDays } = await countPatternAndWorked(
            q,
            contract.id,
            row.window_from,
            row.window_to,
          )
          const ratioExact = patternDays === 0 ? new Dec(0) : new Dec(workedDays).div(patternDays)
          const ratio = ratioExact.greaterThan(capRatio) ? capRatio : ratioExact
          lines.push({
            lineType: 'allowance_general',
            hourClass: null,
            quantitySeconds: null,
            quantity: ratio
              .toDecimalPlaces(parameters.rounding_dp, Decimal.ROUND_DOWN)
              .toString(),
            unitRate: amount.toString(),
            exactAmount: amount.mul(ratio).toString(),
            ruleId: resolution.rule.id,
            sequence: lines.length + 1,
          })
          continue
        }
        const lineType =
          row.scope === 'personal'
            ? 'allowance_personal'
            : row.scope === 'purpose'
              ? 'allowance_purpose'
              : 'bonus'
        lines.push({
          lineType,
          hourClass: null,
          quantitySeconds: null,
          quantity: null,
          unitRate: amount.toString(),
          exactAmount: amount.toString(),
          ruleId: resolution.rule.id,
          sequence: lines.length + 1,
        })
      }
      return lines
    },
  }
}
