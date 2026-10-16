import type { TestApp } from '../../support/app.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture, type OrgFixture } from '../p1/index.js'
import { seedRosterCoverFixture } from '../p2/index.js'
import { seedAttendanceRecordFixture } from '../p3/index.js'
import { seedClientRepActor, seedEmployeeActor, seedStationActor } from './actors.js'
import type { ClientRepActorFixture, EmployeeActorFixture, StationActorFixture } from './actors.js'
import { seedChainFixture, type ChainFixture, type SeedChainStationOption } from './chains.js'

/**
 * Legacy worker-day fixture for phase-2/3 payroll/billing regression cases.
 * P1 attendance approval routing uses `workflow/approval-routing/fixtures.ts`.
 *
 * `seedChainWorld` — the one call every M spec starts from (`tasks.md`'s wave-1
 * "extra names below … are cases inside those files" note). Composes an org, a
 * person with one live contract, `records` `captured` attendance records in
 * the department, the department's default chain, and the chain's actors.
 *
 * **A literal `PERIOD`, not an imported constant — deliberately (session
 * memory: "p2→p3 circular import makes module-scope p2 constants undefined in
 * p3 fixtures").** `fixtures/p1/index.ts` imports `ensureDeviceFixture` from
 * `p3/index.ts`, `p3/index.ts` imports person/contract builders from
 * `p1/index.ts` AND `dateOf`/`daysInMonth` from `p2/index.ts`, and
 * `p2/index.ts` imports from `p1/index.ts` — a genuine ESM cycle across
 * p1/p2/p3. A MODULE-SCOPE `export const` here computed from one of THEIR
 * module-scope constants can observe an uninitialised value depending on which
 * file the loader resolves first; a literal inside a function body cannot,
 * because every module has finished loading by the time any fixture actually
 * RUNS. `PERIOD` is therefore a plain string, not `import`ed from anywhere.
 */
const PERIOD = '2026-05'
const EIGHT_HOURS_SECONDS = 8 * 3600

export type ChainWorldRecord = {
  id: string
  personId: string
  employmentContractId: string
  entryDate: string
  payableSeconds: number
  deviceSeconds: number
  outOfRoster: boolean
}

export type ChainWorldActors = {
  supervisor: StationActorFixture
  /** Present only when `clientApprovalEnabled`. */
  clientRep?: ClientRepActorFixture
  hr: StationActorFixture
  payrollAccountant: StationActorFixture
  employee: EmployeeActorFixture & { personId: string }
}

export type ChainWorldFixture = {
  org: OrgFixture
  personId: string
  employmentContractId: string
  chain: ChainFixture
  records: ChainWorldRecord[]
  actors: ChainWorldActors
}

export type SeedChainWorldOptions = {
  clientApprovalEnabled: boolean
  /** How many `captured` records to seed, one per day starting `PERIOD`-01. Default 3. */
  records?: number
  /** `yyyy-MM`. Default `PERIOD` (`'2026-05'`) — see this file's header on why it is a literal here, never imported. */
  period?: string
  /** Pinned onto every seeded record (ORCHESTRATION §2.5 A — the fixture states the SUBJECT's numbers; the SUT must not be able to silently zero them). Default 8 h. */
  payableSeconds?: number
  deviceSeconds?: number
  /** Overrides the legacy supervisor-first default chain; a spec that signs through the routing engine needs a preparer first (PD-720). */
  stations?: SeedChainStationOption[]
}

/**
 * `app` is required (not in the brief's compact notation) because every
 * station/client-rep/employee actor below needs a live HTTP session
 * (`app.as()` / `externalAgent()`), which only exists once `createTestApp()`
 * has run.
 */
export async function seedChainWorld(app: TestApp, options: SeedChainWorldOptions): Promise<ChainWorldFixture> {
  const period = options.period ?? PERIOD
  const recordCount = options.records ?? 3
  const payableSeconds = options.payableSeconds ?? EIGHT_HOURS_SECONDS
  const deviceSeconds = options.deviceSeconds ?? payableSeconds

  const org = await seedOrgFixture()
  const person = await seedPersonFixture()
  const contract = await seedContractFixture({
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  // PD-137: a record with non-zero payable_seconds needs roster cover FIRST, or
  // out_of_roster withholds the whole day's number — see seedAttendanceRecordFixture's
  // own doc comment (fixtures/p3/attendance-records.ts).
  await seedRosterCoverFixture({ contractIds: [contract.id], period, hours: 8, restWeekdays: [] })

  const records: ChainWorldRecord[] = []
  for (let day = 1; day <= recordCount; day += 1) {
    const entryDate = `${period}-${String(day).padStart(2, '0')}`
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate,
      payableSeconds,
      deviceSeconds,
    })
    records.push({
      id: record.id,
      personId: record.personId,
      employmentContractId: contract.id,
      entryDate,
      payableSeconds: record.payableSeconds,
      deviceSeconds: record.deviceSeconds,
      outOfRoster: record.outOfRoster,
    })
  }

  const chain = await seedChainFixture({
    scopeKind: 'department',
    scopeRef: org.openDepartmentId,
    clientApprovalEnabled: options.clientApprovalEnabled,
    ...(options.stations ? { stations: options.stations } : {}),
  })

  const supervisor = await seedStationActor(app, {
    roleCode: 'site_supervisor',
    scopes: [{ kind: 'department', ref: org.openDepartmentId }],
  })
  const hr = await seedStationActor(app, {
    roleCode: 'hr',
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
  })
  const payrollAccountant = await seedStationActor(app, {
    roleCode: 'payroll_accountant',
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
  })
  const clientRep = options.clientApprovalEnabled
    ? await seedClientRepActor(app, {
        clientId: org.clientId,
        scopes: [{ kind: 'department', ref: org.openDepartmentId }],
      })
    : undefined
  const employeeActor = await seedEmployeeActor(app, { personId: person.id })

  return {
    org,
    personId: person.id,
    employmentContractId: contract.id,
    chain,
    records,
    actors: {
      supervisor,
      clientRep,
      hr,
      payrollAccountant,
      employee: { ...employeeActor, personId: person.id },
    },
  }
}
