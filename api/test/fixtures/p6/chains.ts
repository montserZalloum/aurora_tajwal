import type {
  ApprovalDecision,
  ApprovalSubjectKind,
  ChainScopeKind,
  StationGate,
  StationKind,
} from '@tajwal/contracts'
import { ROLE_REALM, type RoleCode } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import { fixtureId } from '../p0/index.js'

/**
 * Phase-6 chain and station fixtures (spec §1.1, §2.1; DECISIONS.md PD-450…
 * PD-457). A chain is the SUBJECT configuration of every M test, never its
 * OUTCOME (ORCHESTRATION §2.5 A) — `seedChainFixture` writes only the chain and station
 * configuration. Attendance subjects move through the workflow engine.
 *
 * `role` is truncated per TEST (`api/test/setup.ts`'s `beforeEach`), same as
 * every other reference table this phase's fixtures touch — `ensureRoleId`
 * below is the `seedUser`-style `INSERT … ON CONFLICT (code) DO NOTHING` +
 * read-back idiom (`fixtures/p0/index.ts`'s own `seedUser`), so calling it
 * twice for the same role code inside one test (every default chain names
 * `hr` once per station AND once as an escalation target) is free.
 */

async function ensureRoleId(code: RoleCode): Promise<string> {
  const realm = ROLE_REALM[code]
  const id = fixtureId(`ROLE${code.replaceAll('_', '').slice(0, 10)}`, 1)
  await ownerPool().query(
    `INSERT INTO role (id, code, name_ar, realm, is_system)
     VALUES ($1, $2, $2, $3, true)
     ON CONFLICT (code) DO NOTHING`,
    [id, code, realm],
  )
  const { rows } = await ownerPool().query<{ id: string }>('SELECT id FROM role WHERE code = $1', [code])
  const roleId = rows[0]?.id
  if (!roleId) throw new Error(`ensureRoleId: no role row for code ${code} after insert`)
  return roleId
}

/**
 * `approval_station.station_kind` decides `is_external`/`holds_subject`/
 * `gates` (PD-650 / PD-653): every attendance station, including an external
 * `client_rep`, holds the daily sheet and gates payroll and the invoice.
 */
function deriveFromStationKind(
  stationKind: StationKind,
): { isExternal: boolean; holdsSubject: boolean; gates: StationGate[] } {
  if (stationKind === 'client_rep') {
    return { isExternal: true, holdsSubject: true, gates: ['payroll', 'invoice'] }
  }
  return { isExternal: false, holdsSubject: true, gates: ['payroll', 'invoice'] }
}

export type SeedChainStationOption = {
  sequence: number
  stationKind: StationKind
  roleCode: RoleCode
  required?: boolean
  allowsDual?: boolean
  rotating?: boolean
  turnaroundSlaHours?: number | null
  escalatesToRoleCode?: RoleCode | null
}

/** Spec §2.1's seeded minimum per department: supervisor → [client_rep] → hr → payroll_intake. */
function defaultStations(clientApprovalEnabled: boolean): SeedChainStationOption[] {
  const stations: SeedChainStationOption[] = [
    {
      sequence: 1,
      stationKind: 'supervisor',
      roleCode: 'site_supervisor',
      turnaroundSlaHours: 24,
      escalatesToRoleCode: 'department_head',
    },
  ]
  if (clientApprovalEnabled) {
    stations.push({
      sequence: stations.length + 1,
      stationKind: 'client_rep',
      roleCode: 'external_client_rep',
      turnaroundSlaHours: 48,
      escalatesToRoleCode: 'project_manager',
    })
  }
  stations.push({
    sequence: stations.length + 1,
    stationKind: 'hr',
    roleCode: 'hr',
    turnaroundSlaHours: 24,
    escalatesToRoleCode: 'hr',
  })
  stations.push({
    sequence: stations.length + 1,
    stationKind: 'payroll_intake',
    roleCode: 'payroll_accountant',
    turnaroundSlaHours: 24,
    escalatesToRoleCode: null,
  })
  return stations
}

export type ChainFixtureStation = {
  id: string
  sequence: number
  stationKind: StationKind
  roleId: string
  roleCode: RoleCode
  isExternal: boolean
  holdsSubject: boolean
  required: boolean
  gates: StationGate[]
}

export type ChainFixture = {
  chainId: string
  stations: ChainFixtureStation[]
}

export type SeedChainFixtureOptions = {
  /** The disambiguator — two chains in one test are `n: 1` and `n: 2`. */
  n?: number
  scopeKind?: ChainScopeKind
  /** `department.id` in the common case — spec §2.1's per-department default. */
  scopeRef: string
  clientApprovalEnabled: boolean
  nameAr?: string
  validFrom?: string
  validTo?: string | null
  /** Overrides spec §2.1's seeded minimum entirely when given. */
  stations?: SeedChainStationOption[]
}

/**
 * One `approval_chain` with its `approval_station` rows, written DIRECTLY
 * (ORCHESTRATION §2.5 A — a chain is the SUBJECT of every M test). Defaults to
 * spec §2.1's seeded minimum: supervisor (`site_supervisor`, 24 h, escalates
 * to `department_head`) → [client_rep (`external_client_rep`, 48 h, escalates
 * to `project_manager`) when `clientApprovalEnabled`] → hr (`hr`, 24 h,
 * escalates to `hr`) → payroll_intake (`payroll_accountant`, 24 h, terminal —
 * no escalation target). This builder remains for phase-2/3 regression cases;
 * P1 routing specs use the client-scoped preparer fixture in
 * `workflow/approval-routing/fixtures.ts`.
 */
export async function seedChainFixture(options: SeedChainFixtureOptions): Promise<ChainFixture> {
  const n = options.n ?? 1
  const chainId = fixtureId('CHAIN', n)
  const scopeKind = options.scopeKind ?? 'department'
  const validFrom = options.validFrom ?? '2026-01-01'
  const stationInputs = options.stations ?? defaultStations(options.clientApprovalEnabled)

  await ownerPool().query(
    `INSERT INTO approval_chain (id, scope_kind, scope_ref, name_ar, valid_from, valid_to)
     VALUES ($1, $2, $3, $4, $5::date, $6::date)`,
    [
      chainId,
      scopeKind,
      options.scopeRef,
      options.nameAr ?? `سلسلة ${options.scopeRef}`,
      validFrom,
      options.validTo ?? null,
    ],
  )

  const stations: ChainFixtureStation[] = []
  for (const [index, station] of stationInputs.entries()) {
    const roleId = await ensureRoleId(station.roleCode)
    const escalatesToRoleId = station.escalatesToRoleCode
      ? await ensureRoleId(station.escalatesToRoleCode)
      : null
    const derived = deriveFromStationKind(station.stationKind)
    // Include enough of the chain id to avoid collisions when fixture n values differ
    // before their final four digits (for example, 1 and 900001).
    const stationId = fixtureId(`STN${chainId.slice(-8)}`, index + 1)

    await ownerPool().query(
      `INSERT INTO approval_station
         (id, chain_id, sequence, role_id, is_external, allows_dual, rotating,
          turnaround_sla_hours, escalates_to_role_id, station_kind, holds_subject, required, gates)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::text[])`,
      [
        stationId,
        chainId,
        station.sequence,
        roleId,
        derived.isExternal,
        station.allowsDual ?? false,
        station.rotating ?? false,
        station.turnaroundSlaHours ?? null,
        escalatesToRoleId,
        station.stationKind,
        derived.holdsSubject,
        station.required ?? true,
        derived.gates,
      ],
    )

    stations.push({
      id: stationId,
      sequence: station.sequence,
      stationKind: station.stationKind,
      roleId,
      roleCode: station.roleCode,
      isExternal: derived.isExternal,
      holdsSubject: derived.holdsSubject,
      required: station.required ?? true,
      gates: derived.gates,
    })
  }

  return { chainId, stations }
}

/**
 * A single `approval_action` row, written DIRECTLY for a case whose
 * PRECONDITION is "this actor already acted" (M1 case 3's negative control: the
 * client's own earlier `approve` must survive a later HR reject, so the row has to
 * exist BEFORE the reject under test runs) rather than the OUTCOME a case's own
 * `act`/`reject` call is the one being asserted against. `approval_action` is
 * append-only by privilege (0601) for the application role, not for the owner pool
 * this helper writes through.
 */
export type SeedApprovalActionOptions = {
  n?: number
  legalEntityId: string
  subjectKind?: ApprovalSubjectKind
  subjectRef: string
  stationId: string | null
  actorId: string
  actingForUserId?: string | null
  delegationId?: string | null
  decision: ApprovalDecision
  reasonCodeId?: string | null
  note?: string | null
  at?: string
  batchId?: string | null
  fromStationId?: string | null
  toStationId?: string | null
  subjectHoursSnapshot?: number | null
}

export type ApprovalActionFixture = { id: string }

export async function seedApprovalActionFixture(
  options: SeedApprovalActionOptions,
): Promise<ApprovalActionFixture> {
  const n = options.n ?? 1
  const id = fixtureId('AACT', n)
  await ownerPool().query(
    `INSERT INTO approval_action
       (id, legal_entity_id, subject_kind, subject_ref, station_id, actor_id, acting_for_user_id,
        delegation_id, decision, reason_code_id, note, at, batch_id,
        from_station_id, to_station_id, subject_hours_snapshot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13, $14, $15, $16)`,
    [
      id,
      options.legalEntityId,
      options.subjectKind ?? 'attendance_record',
      options.subjectRef,
      options.stationId,
      options.actorId,
      options.actingForUserId ?? null,
      options.delegationId ?? null,
      options.decision,
      options.reasonCodeId ?? null,
      options.note ?? null,
      options.at ?? new Date().toISOString(),
      options.batchId ?? null,
      options.fromStationId ?? null,
      options.toStationId ?? null,
      options.subjectHoursSnapshot ?? null,
    ],
  )
  return { id }
}
