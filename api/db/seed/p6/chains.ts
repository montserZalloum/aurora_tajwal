import type { CreateApprovalChainInput, StationKind } from '@tajwal/contracts'
import { CLIENTS, SITES } from '@tajwal/seed-data'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createChainService } from '../../../src/surfaces/workflow/index.js'
import type { RoleCode } from '../../../test/authz/matrix.js'
import { ROLE_ID } from '../access-control.js'
import { ownerPool } from '../owner-pool.js'
import { departmentIdFor } from '../p1/org.js'

/**
 * `approval_chain` + `approval_station` for every seed-data department (spec §6, §2.1;
 * gate.md §3 items 2/3/6). One chain per `SITES[].departments[]` entry — the CEM
 * hand-added extras (`org.ts`'s التشدير/الغسيل/التعبئة/الشافطة) are phase-1-only rows
 * with no `clientApproval` fact behind them and are left out, same reasoning `p1/org.ts`
 * gives for keeping them out of the positional department-code derivation.
 *
 * `client_approval_enabled` comes straight from `CLIENTS[].clientApproval` (Cementra,
 * JPMC, Tadamon, AMCO, Attarat = true; Golden, GAS = false — spec §6, confirmed against
 * `packages/seed-data/src/core.ts`).
 *
 * Driven through `createChainService().create()` — realm-mismatch validation
 * (`realmMismatchErrors`, `chain.service.ts`) genuinely checks something a direct
 * INSERT would have to reimplement (a `client_rep` station's `role_id` must resolve to
 * an EXTERNAL-realm role) — rather than direct rows. `create()` mints its own `ulid()`
 * for the chain and every station (no id-injection seam), so idempotency is a
 * NATURAL-KEY detection query first: `(scope_kind, scope_ref, valid_from)` is unique in
 * practice (one chain per department, one `valid_from`), and `approval_chain_no_overlap`
 * (0601) would refuse a second insert anyway — the detection query is what turns that
 * refusal into a silent no-op on a second `pnpm db:seed`.
 */

const CHAIN_VALID_FROM = '2026-01-01'

const WRITE_CTX: WriteContext = {
  actorId: 'p6-seed',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p6-seed-chains',
}

/** Spec §2.1's seeded minimum, the prototype's roles: site_supervisor → [external_client_rep]
 *  → hr → payroll_accountant. `turnaround_sla_hours` 24/48/24/24; `escalates_to_role_id`
 *  department_head / project_manager / hr / NULL — the same shape
 *  `api/test/fixtures/p6/chains.ts`'s `defaultStations()` already exercises. */
function stationsFor(clientApprovalEnabled: boolean): Array<{
  sequence: number
  stationKind: StationKind
  roleCode: RoleCode
  turnaroundSlaHours: number
  escalatesToRoleCode: RoleCode | null
}> {
  const stations: Array<{
    sequence: number
    stationKind: StationKind
    roleCode: RoleCode
    turnaroundSlaHours: number
    escalatesToRoleCode: RoleCode | null
  }> = [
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

async function existingChainId(departmentId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM approval_chain
      WHERE scope_kind = 'department' AND scope_ref = $1 AND valid_from = $2::date
      LIMIT 1`,
    [departmentId, CHAIN_VALID_FROM],
  )
  return rows[0]?.id ?? null
}

async function ensureDepartmentChain(
  departmentId: string,
  nameAr: string,
  clientApprovalEnabled: boolean,
): Promise<void> {
  if (await existingChainId(departmentId)) return
  const input: CreateApprovalChainInput = {
    scope_kind: 'department',
    scope_ref: departmentId,
    name_ar: nameAr,
    client_approval_enabled: clientApprovalEnabled,
    valid_from: CHAIN_VALID_FROM,
    stations: stationsFor(clientApprovalEnabled).map((s) => ({
      sequence: s.sequence,
      role_id: ROLE_ID(s.roleCode),
      station_kind: s.stationKind,
      allows_dual: false,
      rotating: false,
      turnaround_sla_hours: s.turnaroundSlaHours,
      escalates_to_role_id: s.escalatesToRoleCode ? ROLE_ID(s.escalatesToRoleCode) : null,
    })),
  }
  await createChainService().create(input, WRITE_CTX)
}

export async function loadChains(): Promise<void> {
  for (const site of SITES) {
    const client = CLIENTS.find((c) => c.id === site.client)
    if (!client) throw new Error(`seed-data SITES: unknown client ${site.client} for site ${site.id}`)
    for (const name of site.departments) {
      const departmentId = departmentIdFor(site.id, name)
      await ensureDepartmentChain(departmentId, `سلسلة اعتماد ${name} — ${site.name}`, client.clientApproval)
    }
  }
}

/** The chain and its stations for one department, read back after `loadChains()` —
 *  the walk layer and the delegation both need a station id by `station_kind`. */
export type DepartmentChain = {
  chainId: string
  stationIdByKind: Partial<Record<StationKind, string>>
}

export async function departmentChain(departmentId: string): Promise<DepartmentChain> {
  const chainId = await existingChainId(departmentId)
  if (!chainId) {
    throw new Error(`departmentChain: no chain for department ${departmentId} — did loadChains() run?`)
  }
  const { rows } = await ownerPool().query<{ id: string; station_kind: StationKind }>(
    `SELECT id, station_kind FROM approval_station WHERE chain_id = $1`,
    [chainId],
  )
  const stationIdByKind: Partial<Record<StationKind, string>> = {}
  for (const row of rows) stationIdByKind[row.station_kind] = row.id
  return { chainId, stationIdByKind }
}
