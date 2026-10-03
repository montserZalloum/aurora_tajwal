import type { TestApp } from '../../support/app.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedClientRepActor, seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { seedChainFixture, type SeedChainStationOption } from '../../fixtures/p6/chains.js'

export async function seedRoutingWorld(
  app: TestApp,
  dates: string[] = ['2026-09-01'],
  options: { clientFinal?: boolean; n?: number; attendedSegmentSeconds?: number } = {},
) {
  const n = options.n ?? 1
  const org = await seedOrgFixture({ n })
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-09', hours: 8, restWeekdays: [] })

  const records: Array<{ id: string; entryDate: string }> = []
  const sheets: Array<{ id: string; entryDate: string }> = []
  for (const entryDate of dates) {
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate,
      payableSeconds: 28_800,
      deviceSeconds: 28_800,
      // PD-673 R1 + the owner's 3 Oct cut-over ruling (immediate, 2000-01-01): every
      // attendance row in every environment must be segment-backed, so a totals-only row is
      // no longer a legal fact to seed — `attendance_record_has_effective_segment` (1150)
      // refuses it. The row this world wants is an 8 h attended day, so it now says WHEN.
      // A spec that needs a different attended base (R8/BR-16 paste ceilings) passes
      // `attendedSegmentSeconds`.
      segmentSeconds: options.attendedSegmentSeconds ?? 28_800,
    })
    const sheet = await seedDailySheetFixture({
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      sheetDate: entryDate,
    })
    records.push({ id: record.id, entryDate })
    sheets.push({ id: sheet.id, entryDate })
  }

  const chain = await seedChainFixture({
    n,
    scopeKind: 'client',
    scopeRef: org.clientId,
    clientApprovalEnabled: options.clientFinal ?? false,
    validFrom: '2026-01-01',
    stations: [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      {
        sequence: 2,
        stationKind: options.clientFinal ? 'client_rep' : 'custom',
        roleCode: options.clientFinal ? 'external_client_rep' : 'department_head',
      },
    ],
  })
  const origin = chain.stations[0]!
  const final = chain.stations[1]!
  const preparer = await seedStationActor(app, {
    roleCode: 'site_supervisor',
    scopes: [
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'legal_entity', ref: org.legalEntityId },
    ],
    permissions: ['attendance.attendance_record.manage', 'workflow.approval.act', 'workflow.approval.read'],
  })
  const approver = options.clientFinal
    ? await seedClientRepActor(app, { clientId: org.clientId })
    : await seedStationActor(app, {
        roleCode: 'department_head',
        scopes: [{ kind: 'department', ref: org.openDepartmentId }],
        permissions: ['workflow.approval.act', 'workflow.approval.read', 'workflow.approval.reject', 'workflow.approval.batch'],
      })

  return { org, person, contract, chain, origin, final, preparer, approver, records, sheets }
}

export type RoutingWorld = Awaited<ReturnType<typeof seedRoutingWorld>>

/** Replaces the default two-station chain with a custom attendance route in a test. */
export async function configureRoutingChain(
  world: RoutingWorld,
  n: number,
  stations: SeedChainStationOption[],
) {
  await ownerPool().query('DELETE FROM approval_station WHERE chain_id = $1', [world.chain.chainId])
  await ownerPool().query('DELETE FROM approval_chain WHERE id = $1', [world.chain.chainId])
  return seedChainFixture({
    n,
    scopeKind: 'client',
    scopeRef: world.org.clientId,
    clientApprovalEnabled: false,
    validFrom: '2026-01-01',
    stations,
  })
}
