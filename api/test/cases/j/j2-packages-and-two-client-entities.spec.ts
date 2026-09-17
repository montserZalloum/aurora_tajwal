import { settlementResponseSchema } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **J2** — `cases/j/j2-packages-and-two-client-entities.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:86` (§2.2, Group J):
 *
 *   > `j2-packages-and-two-client-entities.spec.ts` | 9 packages with POs; OMCO 866 /
 *   > AMCO 66 in one payout
 *
 * `docs/requirements.md:588` (case J2): «9 work packages with client PO numbers
 * («mhd p.o :om106252»); two client entities in one payout (OMCO 866 / AMCO 66)»; and
 * `docs/requirements.md:235` (FR-PAY-16): a cycle is **not scoped to one client** —
 * «OMCO 866 and AMCO 66 were paid in one settlement». `docs/PRD.md:1822` (§5.5.8) repeats it
 * as the package/PO dimension of `FR-BIL-9` (`requirements.md:260`); `settlement.work_package_ids`
 * is `0510:61` / `rows.ts`.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createSettlementService()` throws
 *   `owedBy('SettlementService', 'P5-T13')` — the assembler is T13's. Labelled `RED HERE`.
 * - **Reaches the writer.** `settlement.work_package_ids` — the column asserted — is written
 *   by `SettlementService.assemble`, never by a fixture. Since the delta landed
 *   `seedPayCycleFixture({ workPackageIds })` (`fixtures/p5/index.ts:637-649,661-678`) the
 *   PACKED CYCLE is the SUBJECT and the SETTLEMENT is the writer's product; this is the
 *   better falsifier than J2's first draft (which asserted `PayCycleService.create`'s echoed
 *   body and left the settlement column untested).
 * - **Golden not from the SUT.** `OMCO`/`AMCO` and the 9-package count are case J2's own
 *   figures (`requirements.md:588`); the response is parsed with `settlementResponseSchema`
 *   (`settlement.ts:35-38`), never hand-typed.
 * - **Negative control is reachable.** Nine packages span MORE than one client, so a
 *   settlement that carried one client's packages only — the defect FR-PAY-16 exists to
 *   forbid — fails the distinct-client assertion; and an assembler that dropped the cycle's
 *   packages entirely fails the nine-package assertion.
 * - **Pins sourced.** FR-PAY-16 (`requirements.md:235`), BR-19 (`requirements.md:322-326`),
 *   case J2 (`requirements.md:588`), `settlement.work_package_ids` (`0510:61`).
 * - **Tenancy probe: N/A.** In-process service, no route, no entity-scoped read by id.
 *
 * PD-147: the world is built inside ONE `it()` (tables truncate per TEST).
 */

const CTX: WriteContext = {
  actorId: 'p5-j2',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-j2-packages',
}

const NINE_PACKAGES = 9

describe('J2 · nine work packages across two client entities ride one settlement', () => {
  it('the settlement carries all nine work_package_ids and they span more than one client', async () => {
    await seedPayrollRuleLayer()

    // Two named client entities plus seven more, each builder call seeding one client, one
    // site and one `work_package` with its own PO (`p1/index.ts:315-332`). The corpus's
    // spelling is «mhd p.o :om106252»; the builder's is `PO-<n>` (`requirements.md:588`).
    const orgs = []
    for (let n = 1; n <= NINE_PACKAGES; n += 1) {
      orgs.push(
        await seedOrgFixture({
          n,
          ...(n === 1 ? { clientCode: 'OMCO' } : {}),
          ...(n === 2 ? { clientCode: 'AMCO' } : {}),
        }),
      )
    }
    const workPackageIds = orgs.map((org) => org.workPackageId)
    expect(new Set(workPackageIds).size, 'nine distinct work packages (J2)').toBe(NINE_PACKAGES)

    // The SUBJECT: the packed free-date cycle (the fixture may now carry `workPackageIds`).
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      classify: false,
      workedDays: [],
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      workPackageIds,
      participants: [
        { contractId: month.contract.id, personId: month.person.id, routing: 'direct' },
      ],
    })

    // RED HERE: `createSettlementService()` throws `owedBy('SettlementService', 'P5-T13')`.
    const settlements = createSettlementService()
    const response = await settlements.assemble(
      { pay_cycle_id: cycle.id, person_id: month.person.id },
      CTX,
    )

    const parsed = settlementResponseSchema.parse(response)
    expect(
      parsed.settlement.work_package_ids.toSorted(),
      'all nine packages reach the one settlement (J2)',
    ).toEqual(workPackageIds.toSorted())

    // FR-PAY-16: the cycle is NOT scoped to one client — the nine packages' clients must be
    // more than one (OMCO/AMCO are the corpus's two, `requirements.md:235,588`).
    const { rows } = await ownerPool().query<{ clients: string }>(
      `SELECT count(DISTINCT client_id)::text AS clients FROM work_package WHERE id = ANY($1::text[])`,
      [workPackageIds],
    )
    expect(Number(rows[0]?.clients ?? '0'), 'one payout, more than one client').toBeGreaterThan(1)
  })
})
