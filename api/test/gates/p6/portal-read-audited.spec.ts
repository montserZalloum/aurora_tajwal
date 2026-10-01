import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clientSheetResponseSchema } from '@tajwal/contracts'
import { seedOrgFixture, seedPersonFixture, seedContractFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { seedChainFixture, seedExternalRepOf } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/** PD-620 supersedes the portal sheet read-audit requirement for both daily and monthly views. */

const DATE = '2026-05-04'
const PERIOD = '2026-05'

// `seedContractFixture` (fixtures/p1/index.ts) has no `ON CONFLICT` on its own INSERT
// (unlike `seedPersonFixture`, `employment_contract` is written unconditionally) — the
// monthly case calls this helper 5 TIMES per person (one per day), and a bare `n:
// 90_000 + n` on every call would re-INSERT the SAME contract id and raise
// `employment_contract_pkey`. Memoised per `n` so the contract is created once and
// every day's record reuses it — the SUBJECT (one employee, five days), never
// re-created per call.
const contractCache = new Map<number, string>()

async function seedPersonRecord(
  n: number,
  org: OrgFixture,
  entryDate: string,
): Promise<{ recordId: string }> {
  let contractId = contractCache.get(n)
  if (contractId === undefined) {
    const person = await seedPersonFixture({ n: 90_000 + n, nameAr: `موظف الكشف ${n}` })
    const contract = await seedContractFixture({
      n: 90_000 + n,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({
      contractIds: [contract.id],
      period: entryDate.slice(0, 7),
      hours: 8,
      restWeekdays: [],
    })
    contractId = contract.id
    contractCache.set(n, contractId)
  }
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contractId,
    departmentId: org.openDepartmentId,
    entryDate,
    payableSeconds: 8 * 3600,
    deviceSeconds: 8 * 3600,
    status: 'captured',
  })
  return { recordId: record.id }
}

async function auditRowsFor(departmentId: string): Promise<
  Array<{ after: { outcome: string; record_ids?: string[] }; actor_id: string | null }>
> {
  const { rows } = await ownerPool().query<{
    after: { outcome: string; record_ids?: string[] }
    actor_id: string | null
  }>(
    `SELECT after, actor_id FROM audit_event
      WHERE entity_type = 'attendance_sheet' AND entity_id = $1 AND action = 'read'
      ORDER BY at`,
    [departmentId],
  )
  return rows
}

describe('PD-620 · portal sheet views write no read audit', () => {
  let app: TestApp
  let org: OrgFixture

  beforeEach(async () => {
    // Each test starts from a fresh, truncated database (test/setup.ts) — the
    // memoised contract ids from a PREVIOUS test no longer exist and must not be
    // reused, or the next test's first record insert 23503s on a dangling FK.
    contractCache.clear()
    app = await createTestApp()
    org = await seedOrgFixture()
    // The chain is a SUBJECT prerequisite (a client-rep sheet read needs a resolvable
    // chain to name `station_id`), never referenced by this file's own assertions.
    await seedChainFixture({
      scopeKind: 'department',
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: true,
    })
  })

  afterEach(async () => {
    await app?.close()
  })

  it('a daily sheet of 12 rows writes no read audit', async () => {
    const rep = await seedExternalRepOf(app, {
      clientId: org.clientId,
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const recordIds: string[] = []
    for (let n = 1; n <= 12; n += 1) {
      recordIds.push((await seedPersonRecord(n, org, DATE)).recordId)
    }

    const response = await rep.agent.get(
      `/api/portal/client/sheets/daily?department_id=${org.openDepartmentId}&date=${DATE}`,
    )
    expect(response.status, `daily sheet answered ${response.status}`).toBe(200)
    const parsed = clientSheetResponseSchema.parse(response.body)
    expect(parsed.rows).toHaveLength(12)
    expect(new Set(parsed.rows.map((row) => row.attendance_record_id))).toEqual(new Set(recordIds))

    const events = await auditRowsFor(org.openDepartmentId)
    expect(events).toHaveLength(0)
  })

  it('a monthly sheet of 12 persons × 5 days (60 rows) writes no read audit', async () => {
    const rep = await seedExternalRepOf(app, {
      clientId: org.clientId,
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const recordIds: string[] = []
    for (let person = 1; person <= 12; person += 1) {
      for (let day = 1; day <= 5; day += 1) {
        const entryDate = `${PERIOD}-${String(day).padStart(2, '0')}`
        recordIds.push((await seedPersonRecord(person, org, entryDate)).recordId)
      }
    }
    expect(recordIds).toHaveLength(60)

    const response = await rep.agent.get(
      `/api/portal/client/sheets/monthly?department_id=${org.openDepartmentId}&period=${PERIOD}`,
    )
    expect(response.status, `monthly sheet answered ${response.status}`).toBe(200)
    const parsed = clientSheetResponseSchema.parse(response.body)
    expect(parsed.rows).toHaveLength(60)
    expect(new Set(parsed.rows.map((row) => row.attendance_record_id))).toEqual(new Set(recordIds))

    const events = await auditRowsFor(org.openDepartmentId)
    expect(events).toHaveLength(0)
  })

  it('two views of the same sheet still write no read audit', async () => {
    const rep = await seedExternalRepOf(app, {
      clientId: org.clientId,
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    await seedPersonRecord(1, org, DATE)

    const first = await rep.agent.get(
      `/api/portal/client/sheets/daily?department_id=${org.openDepartmentId}&date=${DATE}`,
    )
    expect(first.status).toBe(200)
    const second = await rep.agent.get(
      `/api/portal/client/sheets/daily?department_id=${org.openDepartmentId}&date=${DATE}`,
    )
    expect(second.status).toBe(200)

    const events = await auditRowsFor(org.openDepartmentId)
    expect(events).toHaveLength(0)
  })
})
