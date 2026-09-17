import { describe, expect, it } from 'vitest'
import type { EosQuery } from '@tajwal/contracts'
import { createEosService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { seedEosSubjectFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'

/**
 * `gates/p5/eos-enrolled-share-parameter.spec.ts` — `gate.md:102` (§2.3):
 *
 *   > `tax-brackets-empty-halts.spec.ts` · `tax-one-line-per-person-month.spec.ts` ·
 *   > `eos-from-hire-date.spec.ts` · **`eos-enrolled-share-parameter.spec.ts`**
 *
 * `docs/PRD.md:1790-1792` (§5.5.6) frames the question; `DD-6`
 * (`docs/phases/DECISIONS.md:16`) ships the answer: «SSC-enrolled employees accrue only for
 * **pre-enrolment** service». `spec.md:547`: «`enrolled_service_share` applied to service after
 * `enrolment_date` (shipped 0 for enrolled service, `unconfirmed`)». The parameters are
 * `eos.enrolled_service_share` and `eos.accrue_after_ssc_enrolment`
 * (`packages/contracts/src/rules/templates/eos.ts:17-23`), both `unconfirmed`.
 *
 * Hand calculation, stated (hire 2023-06-01, enrolment 2025-01-01):
 *   · pre-enrolment days = 366 (2023-06-01→2024-06-01) + 214 (2024-06-01→2025-01-01) = **580**
 *   · share 0 ⇒ `580 ÷ 365.25 × 600 = 952.7720`
 *   · share 1 ⇒ all service: `1157 ÷ 365.25 × 600 = 1900.6160` (the value
 *     `eos-from-hire-date.spec.ts` pins).
 *
 * ## PD-372 (landed 0513)
 * The split input is the person: `person.ss_enrolled_from`
 * (`api/db/migrations/0513_contract_allowance_and_ss_enrolment.sql`) — the SSC enrolment date
 * the template splits service on; NULL with `ss_enrolled = true` means «enrolled, date
 * unknown» and the whole span accrues at the share. `EosQuery` stays `{ as_of }`
 * (`packages/contracts/src/payroll/eos.ts:13`) and the service reads the person.
 * `seedEosSubjectFixture({ enrolmentDate })` writes `ss_enrolled = true, ss_enrolled_from`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createEosService()` throws `owedBy('EosService', 'P5-T12')`.
 * - **Reaches the writer.** The hire/enrolment dates and the salary are the SUBJECT; the two
 *   accruals are the service's outputs under two rule configurations.
 * - **Golden not from the SUT.** 580/1157 are the hand calendar arithmetic above;
 *   `enrolled_service_share` is the template parameter (`eos.ts:22`).
 * - **Negative control is reachable.** Share 1 must produce the FULL accrual, so a service
 *   that ignored the parameter and always accrued pre-enrolment only would fail that half.
 * - **Pins sourced.** gate.md:102; PRD.md:1790-1792; DECISIONS.md:16 (DD-6); spec.md:547;
 *   eos.ts:17-23; PD-372 (0513, `person.ss_enrolled_from`).
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const AS_OF = '2026-08-01'

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-gate-eos-enrolled',
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['payroll.eos.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('gate p5 · eos-enrolled-share-parameter: enrolled_service_share decides post-enrolment service', () => {
  it('share 0 ⇒ only pre-enrolment service accrues: 952.7720', async () => {
    await seedPayrollRuleLayer({
      parameters: { eos: { accrue_after_ssc_enrolment: true, enrolled_service_share: '0.0000' } },
    })
    // The enrolment date the service splits on IS the person's (0513, PD-372).
    const subject = await seedEosSubjectFixture({
      hireDate: '2023-06-01',
      payRate: '600.0000',
      enrolmentDate: '2025-01-01',
    })
    if (subject.enrolmentDate === null) throw new Error('fixture bug: no enrolment date was written')
    const query: EosQuery = { as_of: AS_OF }

    // RED HERE: `EosService is not implemented yet — P5-T12 owes it`.
    const accrual = await createEosService().accrual(await readerContext(AS_OF), subject.person.id, query)
    // 580 ÷ 365.25 × 600 = 952.7720…
    expect(accrual.accrued, 'only the 580 pre-enrolment days accrue').toBe('952.7720')
  })

  it('share 1 ⇒ all service accrues: 1900.6160 (negative control for the parameter)', async () => {
    await seedPayrollRuleLayer({
      parameters: { eos: { accrue_after_ssc_enrolment: true, enrolled_service_share: '1.0000' } },
    })
    const subject = await seedEosSubjectFixture({
      hireDate: '2023-06-01',
      payRate: '600.0000',
      enrolmentDate: '2025-01-01',
    })
    const query: EosQuery = { as_of: AS_OF }

    // RED HERE: `EosService is not implemented yet — P5-T12 owes it`.
    const accrual = await createEosService().accrual(await readerContext(AS_OF), subject.person.id, query)
    // 1157 ÷ 365.25 × 600 = 1900.6160 … (PD-369: one month per service year, no «÷ 12»)
    expect(accrual.accrued, 'the share of post-enrolment service decides the difference').toBe('1900.6160')
  })
})
