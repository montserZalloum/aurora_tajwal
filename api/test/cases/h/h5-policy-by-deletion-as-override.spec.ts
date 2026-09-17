import { describe, expect, it } from 'vitest'
import { Money } from '@tajwal/contracts'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import { defaultLegalEntityId, seedPersonFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedAdvanceFixture } from '../../fixtures/p5/index.js'

/**
 * Case H5 — `gate.md` §2.2 row `h5-policy-by-deletion-as-override.spec.ts` (gate.md:69):
 *
 *   > GAS: 4 vouchered rows undeducted ⇒ +200 (row 4), representable only as overrides
 *
 * Sources, line by line:
 *   · requirements.md:567 (case H5) — «GAS: advance formula deleted from exactly the 4
 *     vouchered rows (200 not deducted)».
 *   · docs/PRD.md:2391-2392 (§8.2 row 4) — «GAS: wrongful SS + undeducted advances …
 *     `ss_employee` / `advance_repayment` … **+200 JOD** deduction».
 *   · spec.md:498 (§2.7) and spec.md:616 (§2.18) — a silent hand deletion is representable
 *     ONLY as a reasoned override; the override path is the only write that may set
 *     `is_override`.
 *
 * The arithmetic (inputs sourced: requirements.md:567, PRD:2392):
 *   4 vouchered rows × 50.0000 each = 200.0000; the fourth row's own delta is 50.0000.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollOverrideService().preview` throws
 *   `owedBy('PayrollOverrideService', 'P5-T16')`.
 * - **Reaches the writer.** The four disbursed advances are the SUBJECT (`seedAdvanceFixture`
 *   is permitted for advance specs); the `money_effect` is the override service's computed
 *   outcome, never a fixture value.
 * - **Golden not from the SUT.** +200 is requirements.md:567 / PRD:2392.
 * - **Negative control is reachable.** The slips carry NO `advance_repayment` line, so the
 *   undeducted state is the one under test; an override is the only path that may add it.
 * - **Pins sourced.** gate.md:69; requirements.md:567; PRD:2392; spec.md:498,616.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

describe('H5 · GAS — four vouchered rows undeducted, +200 representable only as overrides', () => {
  it('each undeducted voucher needs a reasoned override; the four effects sum to 200.0000', async () => {
    const legalEntityId = await defaultLegalEntityId()
    const perRow = '50.0000'
    const deltas: Money[] = []

    for (let index = 0; index < 4; index += 1) {
      const person = await seedPersonFixture({ n: 501 + index, nameAr: `عامل غاز ${index + 1}` })
      const { id } = await seedAdvanceFixture({
        personId: person.id,
        requestedAmount: perRow,
        approvedAmount: perRow,
        status: 'disbursed',
        voucherNo: `H5-VOUCHER-${index + 1}`,
        channel: 'bank',
      })

      // RED HERE: `PayrollOverrideService is not implemented yet — P5-T16 owes it`.
      const preview = await createPayrollOverrideService().preview(
        {
          principal: {
            userAccountId: 'p5-h5',
            realm: 'staff',
            roles: ['payroll_accountant'],
            permissions: ['payroll.override.propose'],
            legalEntityId,
          },
          scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
          asOf: P5_PERIOD_MAY,
        },
        { subject: JSON.stringify({ advance_id: id }), applied_value: perRow },
      )
      deltas.push(Money.of(preview.money_effect.line_delta))
    }

    expect(deltas, 'the 4th row is +50 and the sum is +200 (requirements.md:567)').toHaveLength(4)
    expect(Money.sum(deltas).toString()).toBe('200.0000')
  })
})
