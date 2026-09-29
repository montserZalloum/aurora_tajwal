import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  seedLookupsFixture,
  seedOrgFixture,
  witnessScaffolder,
  type OrgFixture,
  type ScaffolderFixture,
} from '../../fixtures/p1/index.js'
import { seedAssignmentFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * E2E-R02-016 — QA Run 02 retest D507/D508: an E-3 rate amendment effective on the 1st of a
 * month left every attendance row of that month on the ENDED predecessor; the successor had
 * 0 rows, so the re-run priced basic = 0 while social security was still charged (negative net).
 *
 * `amend()` closed the predecessor and inserted the successor, and nothing moved the person's
 * days: attendance_record / punch_pair / day_classification / billing_classification are keyed
 * by `employment_contract_id`, and so is the roster (`pattern_assignment`), which classification
 * needs. Days from `effective_from` belong to the successor (`[from, to)`), earlier days do not.
 */
const AMEND_ON = '2026-08-01'

function actor(org: OrgFixture): ScopeContext {
  return {
    principal: {
      userAccountId: 'R02016ACTOR00000000000000',
      realm: 'staff',
      roles: ['hr'],
      permissions: [...PERMISSIONS],
      legalEntityId: org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: AMEND_ON,
  }
}

describe('E2E-R02-016 · amend moves the days from effective_from onto the successor', () => {
  let app: TestApp
  let org: OrgFixture
  let scaffolder: ScaffolderFixture

  beforeAll(async () => {
    app = await createTestApp()
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(async () => {
    org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    scaffolder = await witnessScaffolder({ org, lookups })
  })

  async function seedDays(dates: string[]) {
    for (const entryDate of dates) {
      await seedAttendanceRecordFixture({
        employmentContractId: scaffolder.contractId,
        departmentId: org.openDepartmentId,
        entryDate,
        deviceSeconds: 8 * 3600,
        payableSeconds: 8 * 3600,
      })
    }
  }

  async function attendanceOwners(): Promise<Record<string, string>> {
    const { rows } = await ownerPool().query<{ entry_date: string; employment_contract_id: string }>(
      `SELECT entry_date::text AS entry_date, employment_contract_id FROM attendance_record
        WHERE person_id = $1 ORDER BY entry_date`,
      [scaffolder.personId],
    )
    return Object.fromEntries(rows.map((r) => [r.entry_date, r.employment_contract_id]))
  }

  it.each([
    ['the 1st of the month', '2026-08-01'],
    ['mid-month', '2026-08-15'],
  ])('amend effective %s: days before stay, days from it follow the successor', async (_label, from) => {
    const before = '2026-07-31'
    const dayBefore = '2026-08-14'
    await seedDays([before, '2026-08-01', dayBefore, '2026-08-15', '2026-08-20'])
    const result = await createContractService().amend(
      scaffolder.contractId,
      {
        effective_from: from,
        changes: { pay_rate: '45.0000' },
        reason: 'E2E-R02-016 witness',
      },
      actor(org),
    )
    const successorId = result.successor.id
    const owners = await attendanceOwners()
    for (const [date, owner] of Object.entries(owners)) {
      expect(owner, `attendance ${date}`).toBe(date < from ? scaffolder.contractId : successorId)
    }
    expect(Object.keys(owners), 'no row lost or duplicated').toHaveLength(5)
  })

  it('splits the roster assignment at the boundary so classification still finds a roster', async () => {
    await seedAssignmentFixture({
      employmentContractId: scaffolder.contractId,
      validFrom: '2026-07-01',
      validTo: null,
    })
    const result = await createContractService().amend(
      scaffolder.contractId,
      { effective_from: AMEND_ON, changes: { pay_rate: '45.0000' }, reason: 'E2E-R02-016 witness' },
      actor(org),
    )
    const { rows } = await ownerPool().query<{
      employment_contract_id: string
      valid_from: string
      valid_to: string | null
    }>(
      `SELECT employment_contract_id, valid_from::text AS valid_from, valid_to::text AS valid_to
         FROM pattern_assignment WHERE person_id = $1 ORDER BY valid_from`,
      [scaffolder.personId],
    )
    expect(rows).toEqual([
      { employment_contract_id: scaffolder.contractId, valid_from: '2026-07-01', valid_to: AMEND_ON },
      { employment_contract_id: result.successor.id, valid_from: AMEND_ON, valid_to: null },
    ])
  })
})
