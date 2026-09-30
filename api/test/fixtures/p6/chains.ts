import type {
  ApprovalDecision,
  ApprovalSubjectKind,
  ChainScopeKind,
  ClientApprovalState,
  StationGate,
  StationKind,
} from '@tajwal/contracts'
import { ROLE_REALM, type RoleCode } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import { fixtureId } from '../p0/index.js'
import { seedAttendanceRecordFixture, type SeedAttendanceRecordOptions } from '../p3/index.js'

/**
 * Phase-6 chain and station fixtures (spec §1.1, §2.1; DECISIONS.md PD-450…
 * PD-457). A chain is the SUBJECT configuration of every M test, never its
 * OUTCOME (ORCHESTRATION §2.5 A) — `seedChainFixture` writes `approval_chain`/
 * `approval_station` rows DIRECTLY, and `seedSubjectAtStation` places a
 * subject at a station by a plain UPDATE, never through the workflow engine
 * (which does not exist yet — P6-T03 owes it).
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
    `INSERT INTO approval_chain (id, scope_kind, scope_ref, name_ar, valid_from)
     VALUES ($1, $2, $3, $4, $5::date)`,
    [
      chainId,
      scopeKind,
      options.scopeRef,
      options.nameAr ?? `سلسلة ${options.scopeRef}`,
      validFrom,
    ],
  )

  const stations: ChainFixtureStation[] = []
  for (const [index, station] of stationInputs.entries()) {
    const roleId = await ensureRoleId(station.roleCode)
    const escalatesToRoleId = station.escalatesToRoleCode
      ? await ensureRoleId(station.escalatesToRoleCode)
      : null
    const derived = deriveFromStationKind(station.stationKind)
    const stationId = fixtureId(`STN${chainId.slice(-4)}`, index + 1)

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

export type SeedSubjectAtStationOptions = {
  stationId: string
  /** ISO instant. Defaults to `now()`. */
  since?: string
} & ({ recordId: string } | { record: SeedAttendanceRecordOptions })

/**
 * Legacy phase-2/3 fixture only. P1 approval cases submit a daily sheet through
 * the engine and must not use this projection write as approval evidence.
 *
 * Places an EXISTING (or, given `record`, a freshly seeded) `attendance_record`
 * at a station by a plain UPDATE of `status = 'in_chain'`,
 * `current_station_id`, `current_station_since` — the CHECK
 * `attendance_record_station_matches_status` (0602:
 * `(status = 'in_chain') = (current_station_id IS NOT NULL)`) enforces the
 * pair travels together.
 *
 * USE THIS ONLY TO PLACE A SUBJECT BEFORE THE BEHAVIOUR UNDER TEST STARTS
 * (ORCHESTRATION §2.5 A — a fixture creates the SUBJECT, never the OUTCOME). A
 * spec asserting «moved to station X» must reach X through the SUT
 * (`ApprovalService.act`/`.reject`/`.submit`, once P6-T03 lands) — never
 * through this helper, which only sets up where a subject starts.
 */
export async function seedSubjectAtStation(
  options: SeedSubjectAtStationOptions,
): Promise<{ recordId: string }> {
  const recordId =
    'recordId' in options ? options.recordId : (await seedAttendanceRecordFixture(options.record)).id
  const since = options.since ?? new Date().toISOString()

  const { rowCount } = await ownerPool().query(
    `UPDATE attendance_record
        SET status = 'in_chain', current_station_id = $2, current_station_since = $3::timestamptz
      WHERE id = $1`,
    [recordId, options.stationId, since],
  )
  if (rowCount !== 1) {
    throw new Error(
      `seedSubjectAtStation: UPDATE matched ${rowCount} rows for attendance_record ${recordId} — ` +
        'does the record exist?',
    )
  }
  return { recordId }
}

/**
 * Legacy phase-2/3 fixture only. Daily-sheet client approvals use
 * `approval_instance_step` and must not create `client_approval` evidence.
 *
 * P6-T02A ADDITIVE (named in the task's report — ORCHESTRATION §2.5 A "reaches the
 * writer"). A `client_approval` row is spec §2.4's PARALLEL client-track item, opened
 * today only by the (nonexistent) `ApprovalService.act`. A case whose PRECONDITION is
 * "a client item already exists in state X" — M1 case 2 needs a `pending` one to
 * approve, M1 cases 3/9 need one already `approved`/`pending` for a REJECT to act on —
 * cannot reach that precondition through the engine, so this writes the row DIRECTLY,
 * the same idiom `seedSubjectAtStation` uses one function up. USE THIS ONLY FOR A
 * CASE'S STARTING STATE, never for the state a case's own `act`/`reject` call is
 * supposed to produce.
 */
export type SeedClientApprovalItemOptions = {
  n?: number
  attendanceRecordId: string
  stationId: string
  state: ClientApprovalState
  requiredApprovals?: number
  openedAt?: string
  firstActionAt?: string | null
  completedAt?: string | null
  reopenedCount?: number
  lastReasonCodeId?: string | null
}

export type ClientApprovalItemFixture = { id: string }

export async function seedClientApprovalItem(
  options: SeedClientApprovalItemOptions,
): Promise<ClientApprovalItemFixture> {
  const n = options.n ?? 1
  const id = fixtureId('CAPR', n)
  await ownerPool().query(
    `INSERT INTO client_approval
       (id, attendance_record_id, station_id, state, required_approvals,
        opened_at, first_action_at, completed_at, reopened_count, last_reason_code_id)
     VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8::timestamptz, $9, $10)`,
    [
      id,
      options.attendanceRecordId,
      options.stationId,
      options.state,
      options.requiredApprovals ?? 1,
      // P6-T06: a MINUTE before "now", not "now" itself. `actAtClientStation`'s own dual-
      // completion count (approval.service.ts) reads `approval_action WHERE … at >
      // $opened_at` — the real engine always opens the item FIRST (`openOrGetClientApproval`)
      // and every action comes strictly after. A case whose PRECONDITION is "an approval
      // already exists" (M4 case 5's own header: "the fixtures place … the prior approval
      // directly") calls `seedApprovalActionFixture` BEFORE this one, and both default to
      // `new Date()` at their own call time — so the prior action's `at` would otherwise
      // land a few milliseconds BEFORE this item's `opened_at` and silently drop out of the
      // count. Backdating the default is a no-op for every caller that never inspects
      // `opened_at`'s exact value (none does — grepped) and for every caller that passes its
      // own `openedAt` explicitly (M2, M9, gates/p6/client-item-reopen-on-edit).
      options.openedAt ?? new Date(Date.now() - 60_000).toISOString(),
      options.firstActionAt ?? null,
      options.completedAt ?? null,
      options.reopenedCount ?? 0,
      options.lastReasonCodeId ?? null,
    ],
  )
  return { id }
}

/**
 * P6-T02A ADDITIVE (named in the task's report). ONE `approval_action` row, written
 * DIRECTLY — the same idiom as `seedClientApprovalItem` above, for a case whose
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
