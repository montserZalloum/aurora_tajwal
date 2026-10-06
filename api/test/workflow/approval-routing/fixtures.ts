import type { TestApp } from '../../support/app.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer, seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedClientRepActor, seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { seedChainFixture, type SeedChainStationOption } from '../../fixtures/p6/chains.js'
import { createClassificationRunner, drainClassificationRequests } from '../../../src/operations/classification/index.js'
import { drainClassificationRefresh } from '../../../src/operations/classification/roster-refresh-drain.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'

const ROUTING_CLASSIFICATION_CONTEXT = {
  actorId: 'approval-routing-readiness-fixture',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'approval-routing-readiness-fixture',
} as const

/** Classify seeded attendance through the production runner before a test drives a sign. */
export async function prepareAttendanceForApprovalFixture(input: {
  contractIds: readonly string[]
  periods: readonly string[]
  legalEntityId: string
}): Promise<void> {
  const contractIds = [...new Set(input.contractIds)]
  if (contractIds.length === 0) return

  for (const period of [...new Set(input.periods)]) {
    const activeRule = await ownerPool().query<{ id: string }>(
      `SELECT id FROM rule_set
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'
          AND effective_from <= ($2 || '-01')::date
          AND (effective_to IS NULL OR ($2 || '-01')::date < effective_to)
        LIMIT 1`,
      [input.legalEntityId, period],
    )
    if (!activeRule.rows[0]) await seedAttendanceRuleLayer()

    // Roster generation is upstream of classification. Drain it first, then consume any
    // classification refresh and explicit request work before the caller signs a sheet.
    await withTransaction(async (tx) => {
      await drainRefreshQueue(tx)
      await drainClassificationRefresh(tx)
    })
    const classifier = createClassificationRunner()
    for (const contractId of contractIds) {
      await classifier.run(
        { scope: 'contract', ref: contractId, period },
        { ...ROUTING_CLASSIFICATION_CONTEXT, legalEntityId: input.legalEntityId },
      )
    }
    await drainClassificationRequests()
  }
}

export async function seedRoutingWorld(
  app: TestApp,
  dates: string[] = ['2026-09-01'],
  options: { clientFinal?: boolean; n?: number; attendedSegmentSeconds?: number; restWeekdays?: readonly number[] } = {},
) {
  const n = options.n ?? 1
  const org = await seedOrgFixture({ n })
  const dateBounds = [...dates].toSorted()
  const activeRule = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'
        AND effective_from <= $2::date
        AND (effective_to IS NULL OR $3::date < effective_to)
      LIMIT 1`,
    [org.legalEntityId, dateBounds[0] ?? '2026-09-01', dateBounds.at(-1) ?? '2026-09-30'],
  )
  if (!activeRule.rows[0]) await seedAttendanceRuleLayer()
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-09', hours: 8, restWeekdays: options.restWeekdays ?? [] })

  const records: Array<{ id: string; entryDate: string }> = []
  const sheets: Array<{ id: string; entryDate: string }> = []
  for (const entryDate of dates) {
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate,
      payableSeconds: 28_800,
      deviceSeconds: 28_800,
      // Most routing cases use September's in-roster work days. Tests outside that
      // seeded month still need a final base sheet, so resolve the fixture's derived
      // out-of-roster decision rather than carrying an unrelated readiness blocker.
      acceptOutOfRoster: !entryDate.startsWith('2026-09-'),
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

  await prepareAttendanceForApprovalFixture({
    contractIds: [contract.id],
    // This world always seeds September roster cover, even when a test requests no attendance
    // rows (for example, an offline sync command). Consume that roster refresh too.
    periods: [...new Set(['2026-09', ...dates.map((date) => date.slice(0, 7))])],
    legalEntityId: org.legalEntityId,
  })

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
