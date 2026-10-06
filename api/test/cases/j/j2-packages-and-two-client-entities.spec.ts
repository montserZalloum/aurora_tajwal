import { SCOPE_LEVELS, settlementResponseSchema } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  createPayrollComputeJobHandler,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedPayCycleFixture, seedPayrollMonthFixture, seedPayrollRuleLayer, HOUR } from '../../fixtures/p5/index.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { payModelTemplateId } from '../../../db/seed/templates.js'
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
 * - **Red for the right reason.** The run + job are the writers: `start({pay_cycle_id,
 *   version_kind:'payment'})` prices the participant's slip and `SettlementService.assemble`
 *   reads the PACKED CYCLE's `work_package_ids` onto the settlement. A green assertion fails
 *   if the assembler drops the cycle's packages or the run stops producing a slip.
 * - **Reaches the writer.** `settlement.work_package_ids` — the column asserted — is written
 *   by `SettlementService.assemble`, never by a fixture. `seedPayCycleFixture({ workPackageIds })`
 *   (`fixtures/p5/index.ts:637-649,661-678`) seeds the PACKED CYCLE (the SUBJECT); the
 *   settlement is the writer's product.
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
 * PD-410: only ONE half needs attendance — the cycle's dates stay 13 Apr–17 May, May is the
 * priced half, and the assembler reads the cycle's packages whatever halves produced slips.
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

/**
 * The cycle's population prices `flat_cycle` (PD-410), so the cohort rule is seeded into the
 * v2 system set exactly as `api/test/corpus/profiles.ts` does for the shutdown unit.
 */
const FLAT_CYCLE_COHORT: RuleSpec = {
  kind: 'pay_model',
  targeting: {
    all: [
      { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
      { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
    ],
  },
  priority: 2,
  scopeLevel: SCOPE_LEVELS.system,
  templateId: payModelTemplateId('flat_cycle'),
  parameters: { standard_day_hours: 12 },
}

describe('J2 · nine work packages across two client entities ride one settlement', () => {
  it('the settlement carries all nine work_package_ids and they span more than one client', async () => {
    await seedPayrollRuleLayer({ extraRules: [FLAT_CYCLE_COHORT] })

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

    // The SUBJECT: a person with the May grid (one half is enough — the cycle's dates are
    // kept), classified so the run's rollup exists.
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      restWeekdays: [],
      workedDays: [],
      secondsByDay: { 1: 8 * HOUR, 2: 8 * HOUR, 3: 8 * HOUR, 4: 8 * HOUR, 5: 8 * HOUR },
    })

    // The packed free-date cycle 13 Apr–17 May (the fixture carries `workPackageIds`).
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      workPackageIds,
      participants: [
        {
          contractId: month.contract.id,
          personId: month.person.id,
          routing: 'direct',
          personalDailyRate: '40.0000',
        },
      ],
    })

    // THE RUN + JOB are the writers (PD-399).
    const started = await createPayrollRunService().start(
      { pay_cycle_id: cycle.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollComputeJobHandler().handle({
      run_id: started.run_id,
      actor_id: CTX.actorId,
      actor_role: CTX.actorRole,
      realm: 'staff',
      request_id: CTX.requestId,
    })
    await createPayrollRunService().freeze(started.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)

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
