import { describe, expect, it } from 'vitest'
import type { EosQuery } from '@tajwal/contracts'
import { createEosService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { seedEosSubjectFixture } from '../../fixtures/p5/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/eos-from-hire-date.spec.ts` — `gate.md:102` (§2.3):
 *
 *   > `tax-brackets-empty-halts.spec.ts` · `tax-one-line-per-person-month.spec.ts` ·
 *   > **`eos-from-hire-date.spec.ts`** · `eos-enrolled-share-parameter.spec.ts` | halt into
 *   > queue; `INV-20`; **a hand-computed EOS figure stated in the test**
 *
 * `docs/phases/DECISIONS.md:16` (DD-6) is the shipped reading: «`eos` template: service years
 * × last basic wage, **one month per year**; SSC-enrolled employees accrue only for
 * pre-enrolment service; both parameters `unconfirmed`». `gate.md:157` (§3 manual list) says
 * the same: «the seeded person hired 2023-06-01 on 600 shows the accrued figure that matches
 * the hand calculation in `eos-from-hire-date.spec.ts`, with the `unconfirmed` badge».
 * `requirements.md:275` (FR-MIG-2) makes `hire_date` the mandatory migration minimum;
 * `spec.md:547` (§2.11) gives the arithmetics.
 *
 * Hand calculation, stated:
 *   · `service_days` = 2023-06-01 → 2026-08-01 = 366 + 365 + 365 + 61 = **1157**.
 *   · `service_years` = 1157 ÷ 365.25 (the `year_basis` parameter) = 3.167693…
 *   · DD-6: one month's wage per service year ⇒ `3.167693… × 600.00 = 1900.6160`.
 *
 * ## RULED: PD-369
 * `spec.md:547`'s `… × months_per_year_param ÷ 12` is a defect: with `months_per_year` = 1
 * (`packages/contracts/src/rules/templates/eos.ts:15`) the literal `÷ 12` gives
 * `3.167693 × 600 ÷ 12 = 158.3846`, a twelfth of DD-6's «one month per year». PD-369 rules the
 * formula `accrued = service_years × last_basic_wage × months_per_year`, so the figure is
 * **1900.6160** — matching DD-6 (`docs/phases/DECISIONS.md:16`) and the manual checklist
 * (`gate.md:157`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createEosService()` throws
 *   `owedBy('EosService', 'P5-T12')`.
 * - **Reaches the writer.** The person, hire date and contract are the SUBJECT; the accrual
 *   row and its figures are the service's outputs.
 * - **Golden not from the SUT.** 1157 is the hand calculation above; 600.00 and the hire date
 *   are the fixture's inputs; PD-369's formula and DD-6 are the rule.
 * - **Negative control is reachable.** The service is queried with `as_of` 2026-08-01, after
 *   hire; a zero-service path is not the shape under test.
 * - **Pins sourced.** gate.md:102,157; PD-369; DECISIONS.md:16 (DD-6); requirements.md:275;
 *   spec.md:547.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const AS_OF = '2026-08-01'

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-gate-eos',
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['payroll.eos.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('gate p5 · eos-from-hire-date: hired 2023-06-01, as_of 2026-08-01 on 600 (DD-6)', () => {
  it('uses the last wage of an ended contract live on the as-of date', async () => {
    const subject = await seedEosSubjectFixture({ hireDate: '2023-06-01', payRate: '600.0000' })
    await ownerPool().query(
      `UPDATE employment_contract SET status = 'ended', effective_to = '2026-08-01'::date
        WHERE id = $1`,
      [subject.contract.id],
    )

    const accrual = await createEosService().accrual(
      await readerContext(AS_OF), subject.person.id, { as_of: AS_OF },
    )
    expect(accrual.accrued).toBe('1900.6160')
  })

  it('accrues 1157 service days / 3.167693 years / 1900.6160 — the hand figure', async () => {
    const subject = await seedEosSubjectFixture({ hireDate: '2023-06-01', payRate: '600.0000' })
    const query: EosQuery = { as_of: AS_OF }

    // RED HERE: `EosService is not implemented yet — P5-T12 owes it`.
    const accrual = await createEosService().accrual(await readerContext(AS_OF), subject.person.id, query)

    expect(accrual.service_days, '1157 days from 2023-06-01 to 2026-08-01').toBe(1157)
    expect(accrual.service_years, '1157 ÷ 365.25 = 3.167693…').toBe('3.167693')
    expect(accrual.accrued, 'one month’s wage per service year (DD-6): 3.167693… × 600').toBe('1900.6160')
    expect(accrual.confirmed, 'DD-6 is not signed by counsel yet').toBe(false)
    expect(accrual.template_parameters.unconfirmed).toBe(true)
  })
})
